const fs = require('node:fs'),
  path = require('node:path');
// Teste local com PostgreSQL em memória. Requer @electric-sql/pglite no ambiente
// de testes. Não recebe URL, credenciais ou conexão com um banco externo.
const { PGlite } = require('@electric-sql/pglite');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const repo = path.resolve(__dirname, '../..');
const sql = (f) => fs.readFileSync(path.join(repo, 'supabase/migrations', f + '.sql'), 'utf8');
const def = sql('001_initial_schema');
const audit = sql('005_audit_log_uuid_and_ip');
const access = sql('023_viewer_readonly_and_trial_expiry');
const A = '11111111-1111-4111-8111-111111111111',
  B = '22222222-2222-4222-8222-222222222222',
  X = '2020-12-10';
const uid = (n) => '00000000-0000-4000-8000-00000000000' + n;
function section(s, from, to) {
  const i = s.indexOf(from),
    j = s.indexOf(to, i);
  if (i < 0 || j < i) throw Error(from);
  return s.slice(i, j + to.length);
}
async function fixture() {
  const db = new PGlite();
  await db.waitReady;
  await db.exec(
    [
      'create role anon; create role authenticated; create role service_role bypassrls;',
      'create schema auth; create table auth.users(id uuid primary key);',
      "create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;",
      'create table public.companies(id uuid primary key, status text,plan text,trial_until timestamptz);',
      'create table public.profiles(id uuid primary key, company_id uuid,role text);',
      'create table public.register_sessions(company_id uuid,session_date date,pdv_id int);',
      ...['daily_sales', 'closings'].map((t) =>
        section(def, 'create table if not exists public.' + t + ' (', '\n);').replaceAll(
          'uuid_generate_v4()',
          'gen_random_uuid()',
        ),
      ),
      section(audit, 'create table public.audit_log (', '\n);'),
      section(def, 'create or replace function public.get_my_company_id()', '$$;'),
      section(def, 'create or replace function public.dmp_is_closed', '$$;'),
      section(
        access,
        'create or replace function public.dmp_my_access_ok',
        'grant execute on function public.dmp_my_can_write() to authenticated;',
      ),
      'grant usage on schema auth to authenticated; grant select,insert,update,delete on public.daily_sales to authenticated, service_role;',
      "insert into companies(id,status) values('" + A + "','ativa'),('" + B + "','ativa');",
      ...['dono', 'viewer', 'admin', 'financeiro', 'dono'].map(
        (role, i) =>
          "insert into auth.users values('" +
          uid(i + 1) +
          "'); insert into profiles values('" +
          uid(i + 1) +
          "','" +
          (i === 4 ? B : A) +
          "','" +
          role +
          "');",
      ),
      "set app.uid='" + uid(1) + "';",
      'alter table public.daily_sales enable row level security;',
      'create policy by_company on public.daily_sales for all using(company_id=public.get_my_company_id()) with check (company_id=public.get_my_company_id());',
    ].join('\n'),
  );
  return db;
}
async function role(db, r = 'authenticated', n = 1) {
  await db.exec("reset role;set app.uid='" + uid(n) + "';set role " + r + ';');
}
const importSale = (db, day = X, company = A) =>
  db.query(
    "insert into public.daily_sales(company_id,sale_date,payment_method,amount,source) values($1,$2,'pix',800,'icommerce'),($1,$2,'credito',450,'icommerce') on conflict(company_id,sale_date,payment_method,source) do update set amount=excluded.amount",
    [company, day],
  );
const read = async (db, day = X, company = A) =>
  (
    await db.query(
      'select payment_method,amount::float8 as amount,source from daily_sales where company_id=$1 and sale_date=$2 order by payment_method',
      [company, day],
    )
  ).rows;
const save = (db, day = X, v = { dinheiro: 60000, pix: 40000 }, company = A) =>
  db.query('select public.dmp_save_manual_sales($1,$2,$3::jsonb) as ok', [company, day, JSON.stringify(v)]);
async function migrate(db) {
  await db.exec(sql('026_substituicao_vendas_manuais'));
}

// Os identificadores e as vendas são fictícios. As tabelas de vendas,
// fechamento, histórico e as funções de acesso vêm das migrações do projeto.
test('substituição integral na mesma loja e data', async (t) => {
  const db = await fixture();
  t.after(() => db.close());
  const guard = async (company = A) =>
    (await db.query('select dmp_sales_guard($1) as result', [company])).rows[0].result;
  const toggle = async (active) => {
    await db.exec(
      'reset role; alter table daily_sales ' +
        (active ? 'enable' : 'disable') +
        ' trigger dmp_replace_manual_sales;',
    );
    await role(db);
  };
  const dates = ['2020-12-09', '2020-12-11', '2020-12-12'];
  const [otherDay, failedDay, emptyDay] = dates;
  const manual = [
    { payment_method: 'dinheiro', amount: 600, source: 'manual' },
    { payment_method: 'pix', amount: 400, source: 'manual' },
  ];

  await migrate(db);
  await role(db);
  // Use o horário da loja, inclusive quando o servidor já virou o dia em UTC.
  const { ontem, hoje, amanha } = (await db.query(`
    select (dia - 1)::text as ontem, dia::text as hoje, (dia + 1)::text as amanha
    from (select (now() at time zone 'America/Sao_Paulo')::date as dia) d
  `)).rows[0];
  assert.deepEqual(await guard(), {
    company_id: A, active: true, can_write: true, manual_until: ontem, days: [], closed_days: [],
  });
  // Mesmo com proteção ativa, nem o envio direto pode lançar hoje ou amanhã.
  for (const day of [hoje, amanha]) {
    await assert.rejects(save(db, day), /Data inválida/);
    assert.deepEqual(await read(db, day), []);
  }
  await save(db, ontem);
  assert.deepEqual(await read(db, ontem), manual);
  // O bloqueio é da digitação. O agente continua importando o dia em curso.
  await role(db, 'service_role');
  for (const day of [hoje, amanha]) {
    await assert.rejects(
      db.query(
        "insert into daily_sales(company_id,sale_date,payment_method,amount,source) values ($1,$2,'pix',750,'manual')",
        [A, day],
      ),
      /Data inválida/,
    );
  }
  await importSale(db, hoje);
  assert.deepEqual((await read(db, hoje)).map(r => r.amount), [450, 800]);
  await role(db);
  await save(db);
  await save(db, otherDay);
  await save(db, failedDay);
  assert.deepEqual(await read(db), manual);
  await assert.rejects(save(db), { code: '23505' });
  await assert.rejects(save(db, X, { pix: 500 }, B), { code: '42501' });
  await assert.rejects(guard(B), { code: '42501' });
  await assert.rejects(importSale(db), { code: '42501' }); // navegador não é o agente

  await role(db, 'authenticated', 5);
  await save(db, X, { pix: 7500 }, B);
  await role(db, 'service_role');
  await importSale(db);
  const expected = [
    { payment_method: 'credito', amount: 450, source: 'icommerce' },
    { payment_method: 'pix', amount: 800, source: 'icommerce' },
  ];
  assert.deepEqual(await read(db), expected);
  assert.equal(
    (await read(db)).reduce((sum, r) => sum + r.amount, 0),
    1250,
  );
  await importSale(db);
  assert.deepEqual(await read(db), expected);
  assert.deepEqual(await read(db, otherDay), manual);
  assert.deepEqual(await read(db, X, B), [{ payment_method: 'pix', amount: 75, source: 'manual' }]);

  await db.exec('reset role');
  const changes = (await db.query("select before from audit_log where entity='daily_sale_replacement'")).rows;
  assert.equal(changes.length, 1);
  assert.deepEqual(
    changes[0].before.map(({ payment_method, amount, source }) => ({ payment_method, amount, source })),
    manual,
  );
  await role(db);
  assert.deepEqual((await guard()).days, [X]);
  await assert.rejects(save(db), { code: '23505' });
  await role(db, 'authenticated', 5);
  assert.deepEqual((await guard(B)).days, []);
  await role(db, 'authenticated', 2);
  assert.deepEqual(await guard(), {
    company_id: A, active: true, can_write: false, manual_until: null, days: [], closed_days: [],
  });
  await assert.rejects(save(db, emptyDay), { code: '42501' });

  // A falha ao registrar o aviso precisa desfazer a importação também.
  await db.exec(
    "reset role; alter table audit_log add constraint falha_simulada check(entity <> 'daily_sale_replacement') not valid",
  );
  await role(db, 'service_role');
  await assert.rejects(importSale(db, failedDay), { code: '23514' });
  assert.deepEqual(await read(db, failedDay), manual);
  await db.exec('reset role; alter table audit_log drop constraint falha_simulada');
  await role(db);
  assert.deepEqual((await guard()).days, [X]);

  await toggle(false);
  assert.equal((await guard()).active, false);
  assert.equal((await guard()).manual_until, null);
  await assert.rejects(save(db, emptyDay), /Proteção indisponível/);
  assert.deepEqual(await read(db, emptyDay), []);
  await toggle(true);

  for (const bad of [
    {},
    { pix: -1 },
    { pix: 1.5 },
    { troco: 1 },
    { pix: 100, troco: -10 },
    { pix: 1e14 },
    { pix: '1200' },
    { inventado: 12 },
  ]) {
    await assert.rejects(save(db, emptyDay, bad));
  }
  await assert.rejects(save(db, '9999-01-01'), /Data inválida/);
  await db.exec('reset role');
  await db.query('insert into register_sessions values($1,$2,1)', [A, emptyDay]);
  await role(db);
  await assert.rejects(save(db, emptyDay), { code: '23505' });
  await db.exec('reset role');
  await db.query('insert into closings(company_id,year,month) values($1,2020,12)', [A]);
  await role(db);
  await assert.rejects(save(db, '2020-12-13'), /Mês fechado/);
  await role(db, 'service_role');
  const nextMonth = '2021-01-01';
  const batch = () => db.query(
    `insert into daily_sales(company_id,sale_date,payment_method,amount,source)
     values ($1,$2,'pix',800,'icommerce'),($1,$2,'credito',450,'icommerce'),($1,$3,'debito',567,'icommerce')
     on conflict(company_id,sale_date,payment_method,source) do update set amount=excluded.amount`,
    [A, failedDay, nextMonth],
  );
  await batch();
  await batch();
  assert.deepEqual(await read(db, failedDay), manual);
  assert.deepEqual(await read(db, nextMonth), [{ payment_method:'debito', amount:567, source:'icommerce' }]);
  await role(db);
  assert.deepEqual((await guard()).days, [X]);
  assert.deepEqual((await guard()).closed_days, [failedDay]);
  await db.exec('reset role');
  const skipped = await db.query("select entity_id from audit_log where entity='daily_sale_closed'");
  assert.equal(skipped.rows.length, 1);
  // Reabertura simulada apenas na base descartável.
  await db.query('delete from closings where company_id=$1 and year=2020 and month=12', [A]);
  await role(db, 'service_role');
  await batch();
  assert.deepEqual(await read(db, failedDay), expected);
  await role(db);
  assert.deepEqual((await guard()).days, [failedDay, X]);
  assert.deepEqual((await guard()).closed_days, []);
});

test('não alterar histórico se as origens já estiverem misturadas', async (t) => {
  const db = await fixture();
  t.after(() => db.close());
  await db.exec('alter table daily_sales drop constraint daily_sales_source_check');
  await db.query(
    "insert into daily_sales(company_id,sale_date,payment_method,amount,source) values ($1,$2,'dinheiro',600,'manual'),($1,$2,'pix',400,'manual')",
    [A, X],
  );
  await importSale(db);
  assert.equal(
    (await read(db)).reduce((sum, r) => sum + r.amount, 0),
    2250,
  );
  await assert.rejects(migrate(db), /Conferir antes de ativar/);
  await db.exec('rollback');
  assert.equal((await read(db)).length, 4);
});
