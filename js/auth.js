// DM Pay — helpers de autenticacao + sessao
// Uso:
//   await DMPAY.ready()
//   const { user, profile, company } = await DMPAY.session()
//   DMPAY.requireAuth()  // redireciona pra login se nao logado
//   await DMPAY.signIn(email, senha)
//   await DMPAY.signUp(email, senha, nome, companyName)
//   await DMPAY.signOut()

window.DMPAY = (function() {
  const PUBLIC_PAGES = ['login.html', 'wizard.html', 'index.html', ''];
  const mobileLockKey = 'dmpay-mobile-lock';
  const mobileActivityKey = 'dmpay-mobile-last-use';
  const mobileEmailKey = 'dmpay-mobile-login-email';
  const mobileIdentityKey = 'dmpay-mobile-login-identity';
  let _session = null;

  function ready() {
    return new Promise(function(resolve) {
      if (window.sb) return resolve();
      window.addEventListener('dmpay-sb-ready', resolve, { once: true });
      // fallback se ja carregou antes desse JS
      setTimeout(function() { if (window.sb) resolve(); }, 50);
    });
  }

  async function session(force) {
    if (_session && !force) return _session;
    await ready();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) { _session = { user: null, profile: null, company: null }; return _session; }
    const { data: profile } = await sb
      .from('profiles')
      .select('id, name, email, role, permissions, phone, avatar_url, company_id, companies(id, cnpj, legal_name, trade_name, plan, status, trial_until, city, state, logo_url, phone, email, whatsapp, dias_atraso, bloqueado_em)')
      .eq('id', user.id)
      .maybeSingle();
    _session = {
      user: user,
      profile: profile,
      company: profile ? profile.companies : null
    };
    return _session;
  }

  async function requireAuth() {
    const path = location.pathname.split('/').pop();
    if (path === 'mobile.html' && mobileLockReason()) {
      redirectMobileLogin(mobileLockReason());
      return null;
    }
    await ready();
    const s = await session();
    if (!s.user) {
      sessionStorage.setItem('dmpay-redirect', location.pathname + location.search);
      location.replace('login.html');
      return null;
    }
    if (!s.profile) {
      // user existe mas profile nao — algo deu errado no signup
      console.warn('[DMPAY] user sem profile — redirecionando pro wizard');
      location.replace('wizard.html');
      return null;
    }
    // Platform admin (DM Stack Master) nao precisa passar pelo wizard
    const isPlatformAdmin = s.company && s.company.id === window.DMPAY_CONFIG.PLATFORM_COMPANY_ID;
    if (!isPlatformAdmin && (!s.company || !s.company.cnpj)) {
      // wizard ainda nao foi concluido
      if (path !== 'wizard.html') {
        location.replace('wizard.html');
        return null;
      }
    }
    // Bloqueio por inadimplência: empresa com status 'suspensa' ou 'cancelada' só pode
    // acessar meu-plano.html (pra regularizar) ou sair (signOut). Platform admin escapa.
    // 'suspensa' é setado pelo cron asaas-checar-atrasos quando dias_atraso > GRACE_DAYS (7)
    const PAGINAS_LIVRES_BLOQUEIO = ['meu-plano.html', 'login.html', 'wizard.html'];
    const STATUS_BLOQUEIO = ['suspensa', 'cancelada'];
    // Fim do período de teste: status 'trial' com trial_until no passado perde o acesso
    // (o banco também bloqueia os dados — migração 023).
    const trialVencido = !!(s.company && s.company.status === 'trial' && s.company.trial_until && new Date(s.company.trial_until) < new Date());
    if (!isPlatformAdmin && s.company && (STATUS_BLOQUEIO.includes(s.company.status) || s.company.plan === 'expirado' || trialVencido) && !PAGINAS_LIVRES_BLOQUEIO.includes(path)) {
      console.warn('[DMPAY] empresa com status "' + s.company.status + '" — redirecionando pra meu-plano');
      location.replace('meu-plano.html');
      return null;
    }
    return s;
  }

  // Invalida cache quando Supabase renova o token silenciosamente
  window.addEventListener('dmpay-sb-ready', function() {
    sb.auth.onAuthStateChange(function(event) {
      if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_OUT') _session = null;
    });
  }, { once: true });

  async function signIn(email, senha, captchaToken) {
    await ready();
    const opts = { email: email, password: senha };
    if (captchaToken) opts.options = { captchaToken: captchaToken };
    const { data, error } = await sb.auth.signInWithPassword(opts);
    if (error) throw error;
    _session = null;
    return data;
  }

  async function signUp(email, senha, nome, companyName, captchaToken) {
    await ready();
    const { data, error } = await sb.auth.signUp({
      email: email,
      password: senha,
      options: {
        captchaToken,
        data: {
          name: nome,
          company_name: companyName,
          role: 'dono'
        }
      }
    });
    if (error) throw error;
    _session = null;
    return data;
  }

  async function signOut() {
    await ready();
    await sb.auth.signOut();
    _session = null;
    forgetMobileEmail();
    sessionStorage.removeItem('dmpay-redirect');
    location.replace('login.html');
  }

  function mobileLockReason() {
    const reason = localStorage.getItem(mobileLockKey);
    return reason === 'idle' || reason === 'exit' ? reason : null;
  }

  function mobileActivity() {
    const time = Number(localStorage.getItem(mobileActivityKey));
    return Number.isFinite(time) && time > 0 ? time : 0;
  }

  function noteMobileActivity(time) {
    localStorage.setItem(mobileActivityKey, String(time));
  }

  function redirectMobileLogin(reason) {
    sessionStorage.setItem('dmpay-redirect', '/mobile.html');
    location.replace(reason === 'idle' ? 'login.html?mobile=idle' : 'login.html?mobile=exit');
  }

  function completeMobileLogin() {
    noteMobileActivity(Date.now());
    localStorage.removeItem(mobileLockKey);
  }

  function rememberMobileEmail(email, name) {
    if (typeof email !== 'string' || !email.includes('@')) return;
    localStorage.setItem(mobileEmailKey, email);
    const nome = typeof name === 'string' ? name.trim() : '';
    if (nome) localStorage.setItem(mobileIdentityKey, JSON.stringify({ email, name:nome }));
    else localStorage.removeItem(mobileIdentityKey);
  }

  function mobileEmail() {
    return localStorage.getItem(mobileEmailKey) || '';
  }

  function mobileName() {
    try {
      const conta = JSON.parse(localStorage.getItem(mobileIdentityKey));
      return conta?.email === mobileEmail() && typeof conta.name === 'string' ? conta.name : '';
    } catch (_) {
      return '';
    }
  }

  function forgetMobileEmail() {
    localStorage.removeItem(mobileEmailKey);
    localStorage.removeItem(mobileIdentityKey);
  }

  async function signOutMobile(reason) {
    localStorage.setItem(mobileLockKey, reason);
    if (reason === 'exit') forgetMobileEmail();
    _session = null;
    let limite;
    try {
      await Promise.race([
        ready().then(() => sb.auth.signOut({ scope:'local' })),
        new Promise(resolve => { limite = setTimeout(resolve, 2500); })
      ]);
    } catch (_) {
      // A saída deste aparelho também precisa funcionar sem conexão.
    } finally {
      clearTimeout(limite);
    }
    if (mobileLockReason() !== reason) return;
    // Mesma base storageKey da sessão do Supabase em js/supabase.js.
    ['dmpay-auth','dmpay-auth-user','dmpay-auth-code-verifier'].forEach(key => localStorage.removeItem(key));
    localStorage.removeItem(mobileActivityKey);
    sessionStorage.removeItem('dmpay-view-as');
    redirectMobileLogin(reason);
  }

  function postLoginRedirect() {
    const target = sessionStorage.getItem('dmpay-redirect');
    sessionStorage.removeItem('dmpay-redirect');
    // aceita só paths relativos seguros — rejeita esquemas (http, javascript, data), // e chars de controle
    if (target && /^[/a-zA-Z0-9._?=&%#-]+$/.test(target) && !target.startsWith('//')) return target;
    return 'dashboard.html';
  }

  return {
    ready: ready,
    session: session,
    requireAuth: requireAuth,
    signIn: signIn,
    signUp: signUp,
    signOut: signOut,
    signOutMobile,
    redirectMobileLogin,
    mobileLockReason,
    mobileActivity,
    noteMobileActivity,
    completeMobileLogin,
    rememberMobileEmail,
    mobileEmail,
    mobileName,
    forgetMobileEmail,
    postLoginRedirect: postLoginRedirect
  };
})();
