"""Lê o XLSX fornecido sem alterar o arquivo e sem importar abas de autenticação."""
import datetime
import hashlib
import json
import pathlib
import sys
import openpyxl

origem = pathlib.Path(sys.argv[1])
destino = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else 'data/importacao-rh/xlsx-novo-fontes.json')
permitidas = {'Solicitacoes', 'ferias', 'Ferias_Aprovadas', 'Creditos', 'Calendario', 'Saldos'}
def valor(v):
    if isinstance(v, datetime.timedelta):
        return {'duracao_segundos': v.total_seconds()}
    if isinstance(v, (datetime.datetime, datetime.date, datetime.time)):
        return v.isoformat()
    return v

w = openpyxl.load_workbook(origem, read_only=True, data_only=True)
fontes = {}
for aba in w:
    if aba.title not in permitidas:
        continue
    rows = [[valor(v) for v in row] for row in aba.iter_rows(values_only=True)]
    while rows and all(v is None for v in rows[-1]):
        rows.pop()
    fontes[aba.title] = {'values': rows}
if permitidas - fontes.keys():
    raise ValueError('Faltam abas necessárias à conferência do histórico.')
fontes['_arquivo'] = {'nome': origem.name, 'sha256': hashlib.sha256(origem.read_bytes()).hexdigest()}
destino.parent.mkdir(parents=True, exist_ok=True)
destino.write_text(json.dumps(fontes, ensure_ascii=False, indent=2), encoding='utf8')
print(json.dumps({'abas': {k: len(v['values'])-1 for k,v in fontes.items() if k != '_arquivo'}, 'arquivo_alterado': False}))
