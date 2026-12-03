// asaas-webhook (DM Pay) — recebe avisos de cobrança do Asaas.
// Regras:
//  - Um aviso que falhou antes é reprocessado na reentrega (não trava a fila).
//  - Aviso de atraso/exclusão de cobrança só rebaixa o cliente se, consultando o
//    Asaas agora, a cobrança continua em aberto e não há cobrança mais nova já paga.
//  - Aviso de cancelamento de assinatura só cancela se o Asaas confirmar que
//    a assinatura está mesmo inativa/excluída.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const ALLOWED_ORIGINS = [
  "https://dmpayapp.com.br",
  "https://www.dmpayapp.com.br",
  "https://duamrt.github.io",
];
function buildCors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, asaas-access-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_KEY = (Deno.env.get("SB_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"))!;
const WEBHOOK_TOKEN = Deno.env.get("ASAAS_WEBHOOK_TOKEN") ?? "";
const ASAAS_BASE = Deno.env.get("ASAAS_BASE_URL") ?? "https://sandbox.asaas.com/api/v3";
const ASAAS_KEY = Deno.env.get("ASAAS_API_KEY") ?? "";

const PAID = ["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"];

async function asaas(path: string) {
  if (!ASAAS_KEY) throw new Error("asaas_api_key_ausente");
  const r = await fetch(`${ASAAS_BASE}${path}`, {
    headers: { "access_token": ASAAS_KEY, "content-type": "application/json", "User-Agent": "DMPay/1.0" },
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`asaas_http_${r.status}`);
  return t ? JSON.parse(t) : {};
}

// true = o aviso de atraso/exclusão está velho e NÃO deve rebaixar o cliente
async function avisoDeCobrancaSuperado(payment: any, subId: string | null): Promise<boolean> {
  if (payment.id) {
    const atual = await asaas(`/payments/${encodeURIComponent(payment.id)}`);
    if (PAID.includes(atual?.status)) return true;
  }
  if (subId && payment.dueDate) {
    const lista = await asaas(`/payments?subscription=${encodeURIComponent(subId)}&limit=100`);
    const pagoMaisNovo = (lista?.data ?? []).some((p: any) =>
      p.id !== payment.id && PAID.includes(p.status) && String(p.dueDate) >= String(payment.dueDate));
    if (pagoMaisNovo) return true;
  }
  return false;
}

// true = o aviso de cancelamento está velho (assinatura segue ativa no Asaas)
async function cancelamentoSuperado(subId: string): Promise<boolean> {
  const s = await asaas(`/subscriptions/${encodeURIComponent(subId)}`);
  return s?.deleted !== true && s?.status === "ACTIVE";
}

function must<T extends { error: any }>(r: T, ctx: string): T {
  if (r.error) throw new Error(`${ctx}: ${r.error.message ?? r.error}`);
  return r;
}

Deno.serve(async (req) => {
  const cors = buildCors(req);
  const json = (b: unknown, s = 200) =>
    new Response(JSON.stringify(b), { status: s, headers: { ...cors, "content-type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!WEBHOOK_TOKEN) return json({ error: "config_error" }, 500);
  if (req.headers.get("asaas-access-token") !== WEBHOOK_TOKEN) return json({ error: "invalid_token" }, 401);

  const payload = await req.json().catch(() => null);
  if (!payload) return json({ error: "invalid_payload" }, 400);

  const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
  const evento = payload.event as string;
  const payment = payload.payment ?? {};
  const subId: string | null = payment.subscription ?? payload.subscription?.id ?? null;
  const custId = payment.customer ?? payload.customer ?? null;
  const eid = payload.id ??
    `${evento}:${payment.id ?? ""}:${payment.status ?? ""}:${payment.paymentDate ?? payment.dueDate ?? ""}`;

  // Idempotência + reentrega: reaproveita o registro de uma tentativa anterior que falhou.
  let logId: string | null = null;
  {
    const { data: ex } = await sb.from("asaas_eventos").select("id,processado").eq("asaas_event_id", eid).maybeSingle();
    if (ex?.processado) return json({ ok: true, duplicado: true });
    if (ex) {
      logId = ex.id;
    } else {
      const { data: ins, error: insErr } = await sb.from("asaas_eventos")
        .insert({ asaas_event_id: eid, tipo: evento, payment_id: payment.id ?? null, subscription_id: subId, customer_id: custId, payload })
        .select("id").single();
      if (ins) {
        logId = ins.id;
      } else {
        // Corrida com entrega paralela do mesmo evento
        const { data: ex2 } = await sb.from("asaas_eventos").select("id,processado").eq("asaas_event_id", eid).maybeSingle();
        if (ex2?.processado) return json({ ok: true, duplicado: true });
        if (!ex2) {
          console.error("[dmpay-webhook] falha ao registrar evento", insErr?.message);
          return json({ error: "log_error" }, 500);
        }
        logId = ex2.id;
      }
    }
  }
  const marcar = (campos: Record<string, unknown>) => sb.from("asaas_eventos").update(campos).eq("id", logId!);

  try {
    let a: any = null;
    if (subId) {
      const { data } = must(await sb.from("subscriptions").select("*").eq("asaas_subscription_id", subId).maybeSingle(), "busca_assinatura");
      a = data;
    }
    if (!a) {
      await marcar({ processado: true, erro: "sem_assinatura" });
      return json({ ok: true, ignorado: true });
    }
    const cid = a.company_id;
    let resultado = "aplicado";

    switch (evento) {
      case "PAYMENT_CONFIRMED": case "PAYMENT_RECEIVED": case "PAYMENT_RECEIVED_IN_CASH": {
        const cc = payment.creditCard ?? {};
        must(await sb.from("subscriptions").update({
          status: "ativa",
          forma_pagamento: payment.billingType ?? a.forma_pagamento,
          ultimo_pagamento_em: new Date().toISOString(),
          proximo_vencimento: payment.nextDueDate ?? a.proximo_vencimento,
          cartao_ultimos_digitos: cc.creditCardNumber ?? a.cartao_ultimos_digitos,
          cartao_bandeira: cc.creditCardBrand ?? a.cartao_bandeira,
        }).eq("id", a.id), "sub_ativa");
        must(await sb.from("companies").update({ status: "ativa", plan: a.plan, trial_until: null, dias_atraso: 0, bloqueado_em: null }).eq("id", cid), "empresa_ativa");
        break;
      }
      case "PAYMENT_OVERDUE": {
        if (await avisoDeCobrancaSuperado(payment, subId)) { resultado = "ignorado_aviso_antigo"; break; }
        must(await sb.from("subscriptions").update({ status: "atrasada" }).eq("id", a.id), "sub_atrasada");
        must(await sb.from("companies").update({ status: "atrasada", dias_atraso: 1 }).eq("id", cid), "empresa_atrasada");
        break;
      }
      case "PAYMENT_DELETED": {
        if (await avisoDeCobrancaSuperado(payment, subId)) { resultado = "ignorado_aviso_antigo"; break; }
        must(await sb.from("subscriptions").update({ status: "suspensa" }).eq("id", a.id), "sub_suspensa");
        must(await sb.from("companies").update({ status: "atrasada" }).eq("id", cid), "empresa_atrasada");
        break;
      }
      case "PAYMENT_REFUNDED": case "PAYMENT_CHARGEBACK_REQUESTED": case "PAYMENT_CHARGEBACK_DISPUTE": {
        // Estorno é dinheiro devolvido: vale mesmo se chegar atrasado, exceto se já
        // existe cobrança mais nova paga (cliente regularizou depois).
        if (subId && payment.dueDate) {
          const lista = await asaas(`/payments?subscription=${encodeURIComponent(subId)}&limit=100`);
          const regularizou = (lista?.data ?? []).some((p: any) =>
            p.id !== payment.id && PAID.includes(p.status) && String(p.dueDate) > String(payment.dueDate));
          if (regularizou) { resultado = "ignorado_regularizado"; break; }
        }
        must(await sb.from("subscriptions").update({ status: "suspensa" }).eq("id", a.id), "sub_suspensa");
        must(await sb.from("companies").update({ status: "atrasada" }).eq("id", cid), "empresa_atrasada");
        break;
      }
      case "SUBSCRIPTION_DELETED": case "SUBSCRIPTION_INACTIVATED": {
        if (await cancelamentoSuperado(subId!)) { resultado = "ignorado_assinatura_ativa"; break; }
        must(await sb.from("subscriptions").update({ status: "cancelada" }).eq("id", a.id), "sub_cancelada");
        must(await sb.from("companies").update({ status: "cancelada", bloqueado_em: new Date().toISOString() }).eq("id", cid), "empresa_cancelada");
        break;
      }
      case "SUBSCRIPTION_UPDATED": {
        const s = payload.subscription ?? {};
        if (s.billingType) {
          must(await sb.from("subscriptions").update({
            forma_pagamento: s.billingType,
            valor: s.value ?? a.valor,
            proximo_vencimento: s.nextDueDate ?? a.proximo_vencimento,
          }).eq("id", a.id), "sub_update");
        }
        break;
      }
      default:
        break; // eventos informativos (criada, visualizada...) não mudam nada
    }

    await marcar({ processado: true, erro: resultado === "aplicado" ? null : resultado });
    return json({ ok: true, resultado });
  } catch (e) {
    const m = String(e instanceof Error ? e.message : e);
    console.error("[dmpay-webhook]", m);
    await marcar({ erro: m });
    // 500 faz o Asaas reenviar; a próxima tentativa reaproveita este registro.
    return json({ error: "processing_error" }, 500);
  }
});
