// A categoria decide o fluxo. A unidade comercial nunca transforma um produto em serviço.
// "Serviços" é o nome existente no cadastro; "Serviço" aceita a mesma categoria no singular.
export const CATEGORIAS_SERVICO=Object.freeze(['Serviço','Serviços']);
export const CATEGORIA_SERVICO='Serviços';
export const UNIDADE_SERVICO='Serviço';
export const ehServico=item=>CATEGORIAS_SERVICO.includes(item?.categoria);
