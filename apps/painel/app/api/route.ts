import {problema} from '../../lib/http';

function ausente(){return problema(404,'rota','Recurso não encontrado.')}
export {ausente as GET,ausente as POST,ausente as PUT,ausente as DELETE,ausente as PATCH,ausente as OPTIONS};
