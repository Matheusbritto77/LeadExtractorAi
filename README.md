# Extrator de Leads

Extrator de leads com busca via Gemini, streaming por WebSocket, persistencia SQLite normalizada e camada de score para qualificacao.

## Stack

- `Bun`
- `Elysia`
- `WebSocket`
- `@google/generative-ai`
- `bun:sqlite`
- `TypeScript`
- `Zod`

## O que existe hoje

- interface web em `GET /`
- busca em tempo real por `WS /ws`
- busca programatica por `GET /api/search`
- API de leads persistidos em `GET /api/leads`
- exportacao CSV em `GET /api/leads/export.csv`
- historico de execucoes em `GET /api/search-runs`
- healthcheck em `GET /api/health`

## Melhorias ja implementadas

### Normalizacao

- telefones com suporte a multiplos numeros, `phoneOriginal`, `phoneNormalized`, `ddi`, `ddd` e `hasWhatsApp`
- emails normalizados e com `emailDomain`
- websites com `websiteUrl` e `domain`
- nome com `displayName` e `normalizedName`
- endereco estruturado em `country`, `street`, `number`, `neighborhood`, `city`, `state`, `zipCode`
- status padronizado: `raw`, `enriched`, `validated`, `rejected`
- datas padronizadas: `createdAt`, `updatedAt`, `collectedAt`
- chave de deduplicacao com nome normalizado, dominio, telefone e localizacao

### Estruturacao dos dados

- tabela principal `lead_records`
- tabelas relacionadas:
  - `lead_phones`
  - `lead_emails`
  - `lead_websites`
  - `lead_addresses`
  - `lead_social_profiles`
  - `lead_sources`
  - `lead_snapshots`
  - `search_runs`
- snapshots de lead bruto e enriquecido
- migrations reais com `schema_migrations`
- indices para busca por nome, score, segmento, cidade, estado e dominio

### Score e qualificacao

- `qualityScore`
- `completenessScore`
- `confidenceScore`
- `relevanceScore`
- `priorityScore`
- `scoreGrade`
- `scoreBreakdown`

### Captura mais ampla

O pipeline ja suporta capturar e persistir:

- multiplos telefones
- emails
- websites
- enderecos
- redes sociais
- servicos
- area de atendimento
- horario de funcionamento
- rating
- review count
- CNPJ
- fontes e evidencias

## Estrutura do projeto

```text
src/
  application/
    use-cases/
  domain/
    entities/
    interfaces/
    services/
  infrastructure/
    crawlers/
    database/
    repositories/
  presentation/
    controllers/
    pages/
  container.ts
  index.ts
```

## Como rodar

### 1. Instalar dependencias

```bash
bun install
```

### 2. Configurar ambiente

Defina a variavel `GEMINI_API_KEY`.

```bash
export GEMINI_API_KEY="sua-chave"
```

### 3. Iniciar

```bash
bun run dev
```

ou

```bash
bun run start
```

Servidor padrao:

```text
http://localhost:3000
```

## Endpoints

### `GET /`

Interface principal do extrator.

### `WS /ws`

Canal de busca em tempo real.

Payload:

```json
{
  "action": "start",
  "query": "pizzaria",
  "location": "Curitiba, PR"
}
```

Eventos:

```json
{ "type": "status", "payload": "Buscando lote 1" }
```

```json
{ "type": "lead", "payload": { "id": "...", "displayName": "..." } }
```

```json
{ "type": "done" }
```

### `GET /api/search`

Executa a busca e retorna os leads processados.

Parametros:

- `q`
- `l`
- `limit`
- `pages`
- `ultra`

### `GET /api/leads`

Lista leads persistidos com filtros e paginacao.

Filtros suportados:

- `q`
- `country`
- `neighborhood`
- `city`
- `state`
- `zipCode`
- `segment`
- `status`
- `hasPhone`
- `hasEmail`
- `hasWebsite`
- `scoreGrade`
- `minPriorityScore`
- `searchRunId`
- `page`
- `pageSize`
- `sortBy`
- `sortOrder`

### `GET /api/leads/export.csv`

Exporta os leads em CSV usando os mesmos filtros da listagem.

### `GET /api/search-runs`

Lista as ultimas execucoes registradas.

### `GET /api/health`

Healthcheck da aplicacao.

## Scripts

```bash
bun run dev
```

Desenvolvimento com watch.

```bash
bun run start
```

Execucao normal.

## Proximos passos naturais

- filtro por bairro e origem
- exportacao `XLSX`
- endpoint de detalhes do lead
- dashboard de metricas
- integracao com CRM
- estrategia de re-enriquecimento agendado
