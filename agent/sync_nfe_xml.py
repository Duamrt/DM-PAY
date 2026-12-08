# DM Pay - envio automatico de NF-e de compra (iCommerce -> DM Pay)
# Le do iCommerce (SOMENTE LEITURA) o XML das notas de entrada e envia para nfe_inbox.
# O DM Pay (funcao dmp_processar_nfe_inbox) cria fornecedor, nota e contas a pagar.
# Nota repetida e ignorada; nao altera nada no iCommerce.
#
# Uso: python sync_nfe_xml.py [--dias 15] [--dry-run]
import argparse, configparser, json, logging, os, re, sys
from datetime import date, timedelta
from logging.handlers import TimedRotatingFileHandler
from pathlib import Path

import pyodbc
import requests

AQUI = Path(__file__).resolve().parent
# Notas anteriores a esta data ja foram importadas manualmente (lote de 28/11/2026).
# Nao reenviar o passado: criaria contas "em aberto" de notas ja pagas.
PISO = date(2026, 11, 25)

LOG = logging.getLogger("nfe")
LOG.setLevel(logging.INFO)
(AQUI / "logs").mkdir(exist_ok=True)
_fh = TimedRotatingFileHandler(AQUI / "logs" / "nfe.log", when="midnight", backupCount=30, encoding="utf-8")
_fh.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
LOG.addHandler(_fh)
if sys.stdout is not None:  # pythonw (tarefa escondida) nao tem tela
    LOG.addHandler(logging.StreamHandler(sys.stdout))


def achar_config():
    for p in (AQUI / "config.ini", AQUI.parent / "config.ini"):
        if p.exists():
            cfg = configparser.ConfigParser()
            cfg.read(p, encoding="utf-8-sig")
            return cfg
    sys.exit("config.ini nao encontrado")


def credenciais(cfg):
    url = os.environ.get("DMSYNC_SUPABASE_URL") or cfg.get("supabase", "url", fallback="").strip()
    key = os.environ.get("DMSYNC_SUPABASE_SECRET_KEY") or cfg.get("supabase", "service_role_key", fallback="").strip()
    if not url or not key:
        sys.exit("Credenciais Supabase ausentes")
    return url.rstrip("/"), key


def chamar(url, key, metodo, caminho, corpo=None, prefer=None, params=None):
    h = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    if prefer:
        h["Prefer"] = prefer
    r = requests.request(metodo, f"{url}/rest/v1/{caminho}", headers=h, params=params,
                         data=json.dumps(corpo) if corpo is not None else None, timeout=120)
    if r.status_code >= 400:
        raise RuntimeError(f"{metodo} {caminho} -> {r.status_code} {r.text[:300]}")
    return r.json() if r.text else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dias", type=int, default=15)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    cfg = achar_config()
    company_id = cfg["app"]["company_id"].strip()
    desde = max(date.today() - timedelta(days=a.dias), PISO)

    cn = pyodbc.connect(cfg["sqlserver"]["connection_string"], autocommit=True, readonly=True, timeout=30)
    cur = cn.cursor()
    cur.execute("""
        SELECT NFE_CHAVE, NFE_XML_IMPORTACAO
        FROM NOTAS_FISCAIS WITH (NOLOCK)
        WHERE NFE_TIPO = 'E' AND NFE_DATA >= CONVERT(datetime, '%s', 120)
          AND (NFE_STATUS IS NULL OR NFE_STATUS NOT IN ('C', 'X'))
          AND NFE_XML_IMPORTACAO IS NOT NULL AND DATALENGTH(NFE_XML_IMPORTACAO) > 100
    """ % desde.isoformat())  # data montada aqui (o driver antigo nao aceita data como parametro)
    linhas = []
    for chave, xml in cur.fetchall():
        xml = str(xml or "").strip()
        k = re.sub(r"\D", "", str(chave or ""))
        if len(k) != 44:
            m = re.search(r'Id="NFe(\d{44})"', xml)
            k = m.group(1) if m else ""
        if len(k) == 44 and "<infNFe" in xml:
            linhas.append({"company_id": company_id, "nfe_key": k, "xml": xml, "source": "agent"})
    cn.close()
    LOG.info("nfe: %d notas com XML desde %s", len(linhas), desde)

    if a.dry_run or not linhas:
        return

    url, key = credenciais(cfg)
    # ignore-duplicates: nota ja enviada antes nao e reenviada nem reprocessada
    for i in range(0, len(linhas), 20):
        chamar(url, key, "POST", "nfe_inbox", linhas[i:i + 20],
               prefer="resolution=ignore-duplicates,return=minimal",
               params={"on_conflict": "company_id,nfe_key"})
    res = chamar(url, key, "POST", "rpc/dmp_processar_nfe_inbox", {"p_limit": 500})
    LOG.info("nfe: processamento %s", res)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        LOG.exception("nfe: falhou: %s", e)
        sys.exit(1)
