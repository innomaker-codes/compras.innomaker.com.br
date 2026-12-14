// Solicitações são pessoais, inclusive para RH e Admin. Consulta e aprovação têm regras próprias.
export const podeSolicitarPor=(user,usuarioId)=>Number(usuarioId)===user.id;
