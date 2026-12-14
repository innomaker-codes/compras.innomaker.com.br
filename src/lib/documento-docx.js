// DOCX é um ZIP com diretório central e as entradas obrigatórias do documento Word.
// Apenas lê metadados; nunca descompacta nem executa o conteúdo do arquivo.
export function ehDocx(buf) {
  if(buf.length<22||buf.readUInt32LE(0)!==0x04034b50)return false;
  let fim=-1;
  for(let i=buf.length-22;i>=Math.max(0,buf.length-65557);i--)if(buf.readUInt32LE(i)===0x06054b50&&i+22+buf.readUInt16LE(i+20)===buf.length){fim=i;break;}
  if(fim<0||buf.readUInt16LE(fim+4)!==0||buf.readUInt16LE(fim+6)!==0)return false;
  const quantidade=buf.readUInt16LE(fim+10),inicio=buf.readUInt32LE(fim+16),tamanho=buf.readUInt32LE(fim+12);
  if(!quantidade||quantidade>5000||inicio+tamanho!==fim)return false;
  const nomes=new Set();let pos=inicio;
  for(let i=0;i<quantidade;i++){
    if(pos+46>fim||buf.readUInt32LE(pos)!==0x02014b50)return false;
    const nome=buf.readUInt16LE(pos+28),extra=buf.readUInt16LE(pos+30),comentario=buf.readUInt16LE(pos+32);
    if(pos+46+nome+extra+comentario>fim)return false;
    nomes.add(buf.subarray(pos+46,pos+46+nome).toString('utf8'));
    pos+=46+nome+extra+comentario;
  }
  return pos===fim&&nomes.has('[Content_Types].xml')&&nomes.has('word/document.xml');
}
