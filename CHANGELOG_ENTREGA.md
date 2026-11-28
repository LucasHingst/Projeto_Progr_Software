# Relatório de implementação a partir do PDF

## Auditoria do `src.zip` original

| Item | Estado encontrado | Ação nesta entrega |
|---|---|---|
| `src/db (1).ts` | Conexão SQLite mínima; nome não corresponde ao import `./db` | Substituído por `src/db.ts` com migrações aditivas e tabelas do domínio |
| `src/index.ts` | CRUD parcial; rota de sticker contém chave de método vazia `: (req) =>`, erro de sintaxe | Roteamento corrigido por `Bun.serve({ fetch })`; `PUT /user/:id` existente foi preservado e não foi criado `PUT /sticker/:id` |
| `POST /sticker` | Comentado | Implementado com autenticação, validação, upload local e status `PENDENTE` |
| `PATCH /sticker/:id` | Atualizava dados sem proprietário/moderação | Mantido como atualização parcial, com autorização e sem permitir status privilegiado |
| `DELETE /sticker/:id` | Exclusão física direta | Passou a ser remoção lógica para preservar vínculos/histórico |
| Usuários | CRUD básico; hash não retornado, mas sem autenticação completa | Cadastro/login/logout/sessão e autorização de perfil |
| Murais | Ausentes | CRUD, privacidade e exploração pública |
| Colocação de stickers | Ausente | Tabela própria `mural_stickers` e endpoints de transformação |
| Coleções | Ausentes | CRUD e vínculos N:N com unicidade |
| Curtidas/salvos | Ausentes | Operações distintas com unicidade |
| Moderação | Ausente | Status/auditoria, adaptador de provedor opcional e revisão manual protegida |
| Interface | Página de teste simples | Aplicação web MVP e painel antigo preservado em `/teste.html` |

## Correção específica da sintaxe

A expressão inválida `: (req) => { ... }` não é uma rota HTTP válida. O PDF orienta que `PUT` não deve ser adicionado automaticamente. A implementação preserva o `PUT /user/:id` que já estava no arquivo recebido, mas não cria um `PUT /sticker/:id`; as alterações parciais de stickers usam `PATCH`.

## Preservação

O ZIP de entrada foi lido e extraído em uma pasta de auditoria. O arquivo original não foi sobrescrito. Toda a implementação foi feita em uma pasta de entrega separada.

## Validações executadas nesta sessão

- Leitura integral do texto do PDF de 16 páginas e renderização das páginas para inspeção.
- Inventário e leitura dos quatro arquivos do ZIP original.
- Checagem sintática de todos os arquivos TypeScript via TypeScript `transpileModule`.
- Type-check do código backend com `tsc` e stubs locais para APIs do Bun, para detectar erros de tipos entre os módulos.
- `node --check` em `public/app.js` e `public/teste.js`.
- Execução do DDL e das migrações em um banco SQLite temporário via `node:sqlite`.

## Validação não executada

O runtime Bun não estava instalado nesta sessão e a tentativa de consulta/instalação por npm excedeu o tempo disponível. Portanto, `bun run dev`, `bun run typecheck` com os tipos reais de Bun e `bun test` ainda precisam ser executados no computador do projeto. A entrega não declara esses testes como aprovados.


## Correções de segurança e privacidade (26/11/2026)

- `.gitignore` agora protege `.env` e variantes, preservando `.env.example`; removida a configuração de token administrativo compartilhado.
- Adicionada migração SQLite aditiva para `users.role` com padrão `USER`.
- A sessão interna recupera `role`, mas os serializadores de conta não o expõem.
- A rota de decisão de moderação exige sessão ADMIN e limita tentativas.
- Criado `scripts/promote-admin.ts` para promover a primeira conta localmente, sem endpoint público.
- Listagem de usuários e painel de teste não exibem e-mails.
- Arquivos `/teste.*` ficam disponíveis somente fora de produção.
- Alteração de senha revoga todas as sessões e limpa o cookie.
- Requisições mutáveis exigem `Origin` confiável; login/cadastro e upload recebem rate limit usando IP obtido de `server.requestIP`.
- Configuração de produção exige `NODE_ENV`, `APP_ENV`, `APP_ORIGIN` HTTPS e URL HTTPS para moderação quando configurada.
- Atualizados testes de regressão e documentação.

**Validação pendente:** o ambiente de edição não possui Bun instalado; `bun run typecheck` e `bun test` precisam ser executados em ambiente com Bun antes de considerar a entrega pronta para produção.
