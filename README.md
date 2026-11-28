# Sticker Mural

Aplicação web de composição visual com stickers, construída em **TypeScript + Bun + SQLite**.

## Funcionalidades

- Cadastro, login, logout e sessão protegida por cookie.
- Perfil básico com nome de usuário, email e biografia.
- Criação, edição, exclusão e exploração de murais públicos.
- Posicionamento de stickers com posição, tamanho, rotação e camada.
- Biblioteca pública de stickers com pesquisa e filtro por categoria.
- Envio direto de stickers à biblioteca, sem aprovação ou fila de moderação.
- Upload local de PNG/JPG/WEBP, até 2 MB, com verificação de assinatura do arquivo.
- Coleções pessoais, curtidas e salvamentos de murais.

## Requisitos e execução

- Bun instalado. O projeto usa `bun:sqlite`, sem instalação separada do SQLite.

Na raiz do projeto:

```bash
bun install
bun run dev
```

Abra `http://localhost:3000`.

Para verificar tipos e testes:

```bash
bun run typecheck
bun test
```

O banco `database.sqlite` é criado automaticamente. É possível definir `STICKER_MURAL_DB` e `STICKER_MURAL_UPLOAD_DIR` no ambiente.

## Rotas principais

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
| GET | `/user/:id` | Consultar perfil público ou próprio |
| PATCH | `/user/:id` | Atualizar o próprio perfil |
| DELETE | `/user/:id` | Excluir a própria conta |
| GET | `/user/:id/murals` | Murais do perfil |
| GET | `/user/me/saved-murals` | Murais salvos pela sessão |

### Stickers
| Método | Rota | Finalidade |
|---|---|---|
| GET | `/sticker` | Listar e pesquisar stickers |
| POST | `/sticker` | Adicionar sticker autenticado à biblioteca |
| GET | `/sticker/:id` | Consultar sticker |
| PATCH | `/sticker/:id` | Editar sticker próprio |
| DELETE | `/sticker/:id` | Remover sticker próprio |

### Murais e coleções
| Método | Rota | Finalidade |
|---|---|---|
| GET/POST | `/mural` | Listar/criar murais |
| GET | `/mural/public` | Explorar murais públicos |
| GET/PATCH/DELETE | `/mural/:id` | Consultar/editar/excluir mural |
| GET/POST | `/mural/:id/stickers` | Listar/adicionar stickers ao mural |
| PATCH/DELETE | `/mural/:id/stickers/:placementId` | Editar/remover posicionamento |
| GET/POST | `/collection` | Listar/criar coleções |
| GET/PATCH/DELETE | `/collection/:id` | Consultar/editar/excluir coleção |
| POST/DELETE | `/collection/:id/stickers/:stickerId` | Adicionar/remover sticker |
| POST/DELETE | `/mural/:id/like` | Curtir/descurtir |
| POST/DELETE | `/mural/:id/save` | Salvar/remover dos salvos |

## Segurança e dados

- Senhas são armazenadas com hash via `Bun.password`.
- Sessões usam token aleatório, armazenado no banco somente como hash.
- Cookies usam `HttpOnly`, `SameSite=Lax` e `Secure` em produção.
- Rotas de escrita validam a origem da requisição.
- Login, cadastro e envio de stickers têm limites de tentativas.
- Upload valida tipo, tamanho e assinatura do arquivo; o nome é gerado pelo servidor.
- Edições e exclusões verificam a propriedade do recurso.
- Migrações são aditivas e não apagam dados existentes.

### Compatibilidade com bancos antigos

A coluna antiga `stickers.status` pode permanecer no SQLite para compatibilidade, mas não controla mais a visibilidade ou o uso dos stickers. Na inicialização, os stickers existentes são normalizados como disponíveis. A tabela histórica `sticker_moderation_requests`, se já existir, não é consultada nem modificada; ela não é criada em bancos novos.

## Arquivos relevantes

- `src/db.ts`: conexão e migrações SQLite.
- `src/http.ts`: validação HTTP, respostas e sessão.
- `src/media.ts`: validação e armazenamento de imagens.
- `src/services.ts`: regras de domínio, persistência e autorização.
- `src/index.ts`: servidor Bun e roteamento HTTP.
- `public/index.html`, `public/app.js`, `public/styles.css`: interface web.
- `tests/api.test.ts`: testes de API.
