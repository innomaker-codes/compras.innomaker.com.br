// XML de NF-e de exemplo (layout 4.00), para os testes.
export const XML_NFE = (valor = '600.00', cnpj = '11222333000181', venc = '2030-01-15') => `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe35261111222333000181550010000012341000012345" versao="4.00">
<ide><cUF>35</cUF><nNF>1234</nNF><serie>1</serie><dhEmi>2026-11-20T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>${cnpj}</CNPJ><xNome>Náutica Exemplo Comércio Ltda</xNome></emit>
<dest><CNPJ>00111222000133</CNPJ></dest>
<total><ICMSTot><vProd>${valor}</vProd><vNF>${valor}</vNF></ICMSTot></total>
<cobr><dup><nDup>001</nDup><dVenc>${venc}</dVenc><vDup>${valor}</vDup></dup></cobr>
</infNFe></NFe></nfeProc>`;
