# Sticker Mural

Aplicação web de composição visual com stickers, construída em **TypeScript + Bun + SQLite**, conforme a especificação técnica do projeto.

## 1. O que foi implementado nesta versão

- Cadastro, login, logout e identificação da sessão.
- Sessão persistida no SQLite por token aleatório armazenado como hash; cookie `HttpOnly`, `SameSite=Lax` e `Secure` em produção.
- Perfil básico: nome de usuário, email e biografia.
- CRUD de murais, propriedade, privacidade e exploração de murais públicos.
- Associação `mural_stickers` para guardar posição, largura, altura, rotação e camada de cada sticker colocado.
- Biblioteca de stickers aprovados e envio autenticado de novos stickers.
- Upload local em desenvolvimento: PNG/JPG/WEBP, máximo de 2 MB, verificação simples da assinatura do arquivo e nome de arquivo gerado pelo servidor.
- Status de moderação e histórico da solicitação; uma falha técnica nunca aprova um sticker.
- Coleções pessoais e relacionamento N:N com stickers.
- Curtidas e salvamentos independentes, com unicidade no banco.
- Interface web simples para cadastro/login, dashboard, exploração, biblioteca, editor de mural, coleções, salvos e perfil.
- Painel de teste antigo preservado em `/teste.html`.

## 2. Requisitos

- Bun instalado (recomendado uma versão atual).
- Não é necessário instalar SQLite separadamente: o projeto usa `bun:sqlite`.

## 3. Instalação e execução

Na pasta raiz do projeto:

```bash
bun install
bun run dev
```

Abra `http://localhost:3000`.

Para iniciar sem modo watch:

```bash
bun run start
```

Para conferir tipos e testes:

```bash
bun run typecheck
bun test
```

O banco `database.sqlite` é criado automaticamente na primeira execução. Para utilizar outro arquivo, defina `STICKER_MURAL_DB` no ambiente. O diretório local de imagens pode ser alterado com `STICKER_MURAL_UPLOAD_DIR` (por padrão, `public/uploads`).

## 4. Migração e preservação dos dados antigos

A inicialização cria o diretório do arquivo SQLite quando necessário, cria as tabelas ausentes e adiciona colunas às tabelas antigas `users` e `stickers`. As migrações são aditivas e não executam `DROP TABLE`, não apagam linhas e não recriam o banco.

Stickers que já existiam antes desta versão recebem o status legado `APROVADO` para que os registros da biblioteca antiga continuem disponíveis. Todo sticker novo enviado por um usuário começa como `PENDENTE`.

A criação do índice de email sem distinção de maiúsculas/minúsculas pode emitir um aviso se o banco legado já tiver dois emails que diferem apenas por caixa. Nesse caso, corrija manualmente a duplicidade antes de tentar criar o índice novamente; os registros não são alterados automaticamente.

## 5. Contratos e rotas principais

### Autenticação

| Método | Rota | Finalidade |
|---|---|---|
| POST | `/auth/register` | Cadastrar e iniciar sessão |
| POST | `/auth/login` | Entrar |
| POST | `/auth/logout` | Encerrar sessão |
| GET | `/auth/me` | Consultar identidade atual |

### Usuários

| Método | Rota | Finalidade |
|---|---|---|
| GET | `/user` | Listagem de desenvolvimento, desabilitada em produção |
| POST | `/user` | Cadastro compatível com o CRUD antigo |
| GET | `/user/:id` | Consultar perfil público ou próprio |
| PUT | `/user/:id` | Substituição completa dos campos originais (nome, email e senha), com verificação de propriedade |
| PATCH | `/user/:id` | Atualizar parcialmente o próprio perfil |
| DELETE | `/user/:id` | Excluir a própria conta |
| GET | `/user/:id/murals` | Murais públicos do perfil; inclui privados para o próprio usuário |
| GET | `/user/me/saved-murals` | Murais salvos pela sessão atual |

### Stickers e moderação

| Método | Rota | Finalidade |
|---|---|---|
| GET | `/sticker` | Biblioteca pública e stickers próprios |
| POST | `/sticker` | Enviar sticker autenticado para moderação |
| GET | `/sticker/:id` | Consultar sticker visível |
| PATCH | `/sticker/:id` | Atualizar campos permitidos do sticker próprio |
| DELETE | `/sticker/:id` | Remoção lógica do sticker próprio |
| GET | `/sticker/:id/moderation` | Consultar status do envio próprio |

`PUT /user/:id` foi preservado porque já existia no código recebido. Não foi criado `PUT /sticker/:id`: stickers usam `PATCH` para atualização parcial, conforme o contrato atual.

### Murais e posicionamentos

| Método | Rota | Finalidade |
|---|---|---|
| GET | `/mural` | Listar murais públicos e próprios |
| GET | `/mural/public` | Explorar murais públicos |
| POST | `/mural` | Criar mural para o usuário autenticado |
| GET | `/mural/:id` | Consultar mural respeitando privacidade |
| PATCH | `/mural/:id` | Editar metadados/privacidade do próprio mural |
| DELETE | `/mural/:id` | Excluir mural e suas associações |
| GET | `/mural/:id/stickers` | Listar stickers posicionados |
| POST | `/mural/:id/stickers` | Colocar sticker aprovado no mural próprio |
| PATCH | `/mural/:id/stickers/:placementId` | Mover/redimensionar/rotacionar/alterar camada |
| DELETE | `/mural/:id/stickers/:placementId` | Remover somente a colocação |

Coordenadas `x` e `y`, largura e altura são percentuais relativos ao mural (0 a 100). Rotação aceita -180 a 180 graus. Camada aceita inteiro de 0 a 1000.

### Coleções e interações

| Método | Rota | Finalidade |
|---|---|---|
| GET/POST | `/collection` | Listar/criar coleções próprias |
| GET/PATCH/DELETE | `/collection/:id` | Consultar/editar/excluir coleção própria |
| POST | `/collection/:id/stickers` | Adicionar sticker aprovado |
| DELETE | `/collection/:id/stickers/:stickerId` | Remover vínculo |
| POST/DELETE | `/mural/:id/like` | Curtir/descurtir |
| POST/DELETE | `/mural/:id/save` | Salvar/remover dos salvos |

Respostas de sucesso seguem `{ "data": ... }`. Erros seguem `{ "message": "..." }`.

## 6. Moderação por IA: dependência ainda aberta

A especificação não escolheu provedor/modelo de IA. Por isso, não foi inventado um fornecedor nem uma chave de API.

O código possui um adaptador HTTP genérico opcional. Para ativá-lo, configure no ambiente:

```env
MODERATION_API_URL=https://seu-provedor-ou-adaptador
MODERATION_API_KEY=seu-segredo
```

O endpoint configurado deve aceitar `POST` JSON com `task`, dados do sticker e `imageBase64`, e responder com:

```json
{
  "decision": "APPROVE",
  "reason": "Justificativa curta"
}
```

`decision` só aceita `APPROVE`, `REJECT` ou `REVIEW`. Resposta inválida, timeout, HTTP de erro ou falha de rede não aprova o sticker. Sem endpoint configurado, o status permanece `PENDENTE`.

A revisão manual exige uma conta com papel `ADMIN`, validado pelo servidor a partir da sessão autenticada. Não existe token administrativo compartilhado nem header `x-admin-token`. Para promover o primeiro administrador, execute localmente `ADMIN_EMAIL="conta@exemplo.com" bun run promote-admin` com o servidor parado. O script promove somente a conta já cadastrada com esse e-mail; não existe endpoint HTTP para conceder privilégios.

## 7. Segurança e operação

- Login: até 5 tentativas por IP em 15 minutos. Cadastro (incluindo a rota legada `POST /user`): até 5 por IP por hora. Excesso retorna `429` e `Retry-After`.
- Envio de stickers: até 20 envios por IP/usuário por hora, além do limite diário de análises já aplicado pelo serviço.
- Decisões administrativas: até 10 por IP/ADMIN em 10 minutos, depois da validação de sessão e papel.
- A identificação do IP usa `server.requestIP(req)`; o backend não confia em `X-Forwarded-For` fornecido pelo cliente. O contador é em memória e vale para uma única instância. Se houver múltiplas instâncias, usar um contador compartilhado.
- Antes de iniciar a aplicação com uma base antiga, pare o servidor e faça uma cópia de segurança do SQLite. Exemplo para o caminho padrão: `cp database.sqlite database.sqlite.backup`. A migração de `role` é aditiva e define `USER` para as contas existentes.
- Para promover o primeiro administrador, cadastre a conta e execute com o servidor parado: `ADMIN_EMAIL="conta@exemplo.com" bun run promote-admin`. O script não cria usuários e não oferece uma rota pública de promoção.

## 8. Decisões técnicas tomadas para esta entrega

O PDF identifica algumas decisões como abertas. Para deixar a base executável, esta entrega adota provisoriamente:

1. **Sessão:** cookie de sessão opaco, `HttpOnly`, `SameSite=Lax`, com token armazenado no banco apenas como SHA-256; sete dias de validade. Em produção, o cookie também recebe `Secure`.
2. **Imagens:** armazenamento local em `public/uploads` para desenvolvimento. Em produção, migrar para storage externo/objeto e manter no banco somente a referência.
3. **Revisão de moderação:** integração externa configurável e revisão manual protegida por sessão de conta com papel `ADMIN`. Sem configuração, stickers não são publicados.
4. **Exclusão de conta:** murais, posicionamentos, coleções, sessões e interações da conta são removidos por cascata; stickers enviados são preservados com `uploader_id` nulo e o histórico de moderação é mantido.
5. **Atualização:** `PATCH` é usado para edições parciais. O `PUT /user/:id` existente foi mantido para substituição integral dos campos originais. Não existe `PUT /sticker/:id`.

Essas decisões estão concentradas e documentadas para facilitar a substituição depois de uma decisão de produto.

## 9. Arquivos relevantes

- `src/db.ts`: conexão e migrações SQLite.
- `src/http.ts`: validação HTTP, respostas e sessão.
- `src/media.ts`: upload local e fluxo de moderação.
- `src/services.ts`: regras de domínio, persistência e autorização.
- `src/index.ts`: servidor Bun e roteamento HTTP.
- `public/index.html`, `public/app.js`, `public/styles.css`: interface web.
- `src/teste.html`, `src/teste.css`: painel legado de teste.

## 10. Limitações que ainda exigem configuração ou validação externa

- A chamada real de IA depende de um provedor e credenciais que não foram definidos no PDF.
- O armazenamento local é adequado para desenvolvimento, não para produção distribuída.
- A revisão administrativa usa papel `ADMIN` validado pelo backend; ainda não existe painel administrativo com gestão de papéis. A promoção inicial é feita pelo script local.
- Upload aceita PNG/JPG/WEBP e até 2 MB; outros formatos e limites precisam de decisão.
- A interface é um MVP funcional sem framework e sem colaboração em tempo real.

Não marque como pronta a integração com IA nem o deploy de produção antes de configurar e testar esses serviços.
