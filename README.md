# Monitor OLX de carros elétricos

Todo dia de manhã, varre **todos os carros 100% elétricos de particulares anunciados na OLX no Brasil**. Compara cada um com a **FIPE** e manda um relatório com os carros que têm **potencial de negociação**: os que, com um desconto realista, chegariam a **65–78% da FIPE**.

Roda como dois agentes de IA no OpenBot, mais scripts Node que fazem todas as contas e decisões. O robô **só lê páginas públicas**: não faz login, não fala com vendedor e não clica em link de vendedor. Se a OLX pedir CAPTCHA, ele para.

## O que você recebe todo dia

- **Baixas de preço**, com o desconto que ainda falta até 78% da FIPE.
- **Até 15 anúncios abertos e analisados** (descrição, fotos, campos como "financiado" e "de leilão"), ordenados por potencial **Alto / Médio / Baixo**. Para cada um:
  - preço, FIPE e % da FIPE;
  - desconto necessário até 78% e até 65%, em R$ e em %;
  - dias no ar e reduções de preço;
  - sinais de vendedor motivado ("aceito proposta", "vendo rápido", republicação...);
  - alertas e o link.
- **Republicações**: o mesmo carro anunciado com outro ID.
- No fim: "possível golpe" (abaixo de 50% da FIPE), carros sem FIPE e quantos foram excluídos por leilão.

> Potencial é uma classificação por sinais. Não garante desconto nem que o carro seja bom.

## Como funciona

```mermaid
flowchart LR
  A[Rotina 08:30<br/>agente Coletor<br/>modelo barato] -->|roda coletar-olx.js<br/>no navegador| B[(olx-coleta-*.json<br/>~1.000 cartões)]
  B --> C[processar-coleta.mjs<br/>valida e dá o veredito]
  C -->|dedupe.js| D[(cache-operacional.sqlite<br/>histórico, FIPE, aberturas)]
  C -->|COLETA OK / FALHOU /<br/>JA PROCESSADA HOJE| E[agente Consultor<br/>modelo bom]
  E -->|abre até 15 anúncios<br/>extrair-anuncio.js| F[revisar.js]
  F --> D
  E --> G[Relatório para você]
```

1. **Coleta (navegador).** O agente Coletor abre a busca da OLX no navegador do OpenBot e roda `coletar-olx.js` dentro da página. O script lê as ~20 páginas de resultado, confere os filtros (Brasil, particular, mais recentes) e guarda os cartões no IndexedDB do próprio site. Cada chamada da ferramenta tem limite de 2 minutos, então o script **lembra onde parou**: o agente só roda o mesmo texto de novo até ele dizer `continuar:false`. No fim, baixa um único `olx-coleta-<data>.json`.
2. **Processamento (Node, sem IA).** `processar-coleta.mjs` valida o arquivo e escreve sempre uma destas primeiras linhas:
   - `COLETA OK`
   - `COLETA FALHOU: <motivo>`
   - `COLETA JA PROCESSADA HOJE`

   Depois roda `dedupe.js`, que classifica elétrico/híbrido, busca a FIPE, deduplica, detecta baixas e republicações, calcula a pontuação e o potencial de negociação e escolhe os até 15 anúncios a abrir no dia.
3. **Análise (IA).** O agente Consultor recebe a saída. Abre só os anúncios escolhidos, lê cada um com `extrair-anuncio.js`, olha as fotos, grava a revisão com `revisar.js` e escreve o relatório.

## Por que é assim (lições aprendidas)

- **O modelo não decide nada na coleta.** Um modelo barato chegou a refazer a coleta por conta própria e a acusar falha porque leu 978 de 979 anúncios, o que é normal: anúncios entram e saem durante a leitura. Agora quem dá o veredito é o código:
  - aceita até 3% de diferença (mínimo de 10 anúncios);
  - processa só uma coleta por dia, para não apagar as baixas do dia;
  - qualquer exceção vira `COLETA FALHOU` com o motivo.
- **`coletar-olx.js` é só ASCII e não tem barra invertida.** O modelo copia o arquivo para a ferramenta, e no Windows acentos e escapes `ç` eram corrompidos no caminho. Por isso as regex usam `.` no lugar da letra acentuada (`/Pr.xima p.gina/`) e `[0-9]` no lugar de `\d`. **Mantenha assim** se editar.
- **Travas contra repetição.** O script do navegador não refaz uma coleta concluída há menos de 6 h. O processamento não roda duas vezes no mesmo dia; use `--forcar` para passar por cima.
- **Limite de 15 aberturas por dia**, controlado no banco. Abrir anúncio custa tempo e chamadas de modelo, e a fila que sobra fica para o dia seguinte.

## Requisitos

- **Node.js 24** (testado na 24.14). Usa `node:sqlite`, sem nenhuma dependência npm.
- **OpenBot**, para o navegador e os agentes. Os downloads do navegador caem em `~/OpenBot/Downloads`; se usar outra pasta, defina `OLX_DOWNLOADS`.
- Testado no Windows (PowerShell). Os scripts Node devem rodar em qualquer sistema.

## Começando

```powershell
git clone <url-deste-repo> olx-monitor-eletricos
cd olx-monitor-eletricos
npm test          # 48 testes, sem rede
```

O banco `cache-operacional.sqlite` e as pastas `entrada/` e `output/` são criados no primeiro uso e ficam fora do git.

### Rodar uma vez à mão

1. No OpenBot, peça a um agente para abrir `https://www.olx.com.br/autos-e-pecas/carros-vans-e-utilitarios/eletrico?sf=1&f=p` no navegador do OpenBot. Depois, peça que passe o conteúdo de `coletar-olx.js` para `openbot_browser.run_script` (`timeoutMs: 120000`, `finalSnapshot: false`) e repita enquanto voltar `continuar: true`.
2. Valide sem gravar nada:
   ```powershell
   node --no-warnings processar-coleta.mjs --teste
   ```
3. Processe de verdade:
   ```powershell
   node --no-warnings processar-coleta.mjs
   ```
   O resumo completo fica em `output/resumo-processamento.json` e o relatório HTML em `output/relatorio.html`.

A primeira rodada é a base. As baixas de preço e as republicações aparecem a partir da segunda.

### Automatizar no OpenBot

| Agente | Modelo | Onde está o prompt |
|---|---|---|
| **Coletor OLX** | barato (só executa) | rotina diária 08:30: [`prompts/coletor-rotina.md`](prompts/coletor-rotina.md) |
| **Consultor de compras** | bom (analisa fotos e texto) | instruções fixas: [`prompts/consultor-instrucoes.md`](prompts/consultor-instrucoes.md) |
| Ligação Coletor → Consultor | — | [`prompts/consultor-ligacao.md`](prompts/consultor-ligacao.md) |

1. Crie os dois agentes e cole as instruções do Consultor.
2. Crie a rotina diária no Coletor e troque `<PASTA>` pela pasta do clone.
3. No canvas de rotinas, ligue a rotina do Coletor ao Consultor com o texto da ligação.

O procedimento detalhado, com regras de faixa, pontuação, leilão, FIPE e duplicados, está em [`docs/COMO-RODAR.md`](docs/COMO-RODAR.md).

## Ajustar para o seu gosto

| O quê | Onde |
|---|---|
| Faixa de abertura (50%–95% da FIPE), alvo de abertura 65% e teto 78% | `config.json`: `reportMinRatio`, `reportMaxRatio`, `openingRatio`, `ceilingRatio` |
| Limite de 15 aberturas por dia | `aberturas-diarias.mjs` |
| Regras de potencial Alto/Médio/Baixo e palavras de vendedor motivado | `negociacao.mjs` |
| Preferência de desempate: estado **ES** e **BYD Seal 2024/2025** (as preferências de quem montou o projeto) | `negociacao.mjs`, `monitor.mjs`, `relatorio.mjs` (procure `'es'` e `Seal`) e o prompt da ligação |
| Lista de modelos 100% elétricos conhecidos | `monitor.mjs` |

### Usar em outra busca

A coleta serve para outra busca de **carros** na OLX, mas não é só trocar a URL:

- **Busca, caminho e nome:** troque `START_URL`, `PATH` e `SCOPE` no topo de `coletar-olx.js`, e `searchUrl`/`scope` em `config.json`.
- **Checagens:** o script exige localização "Brasil", filtro "Particular" e ordem "Mais recentes". Uma busca regional ou com lojas precisa ajustar essas checagens.
- **Progresso e travas:** todas as buscas usam o mesmo banco do navegador (`openbotColetaOlx`), o mesmo prefixo de arquivo (`olx-coleta-`) e o mesmo SQLite. Para rodar duas buscas, dê nomes próprios a cada uma, senão uma trava a outra.
- **Limite de páginas:** o máximo é 30 (cerca de 1.500 anúncios). Buscas amplas precisam de mais filtros.
- **Outras categorias** (motos, imóveis...): o filtro de cartões, a quilometragem e a análise de FIPE e negociação são próprios de carros.

## Arquivos

| Arquivo | Para quê |
|---|---|
| `coletar-olx.js` | Coleta no navegador (corpo de `run_script`), retomável |
| `processar-coleta.mjs` | Valida a coleta, dá o veredito e roda o processamento |
| `dedupe.js` | Processamento diário (classificar, FIPE, deduplicar, escolher aberturas) |
| `monitor.mjs`, `workflow.mjs`, `cache.mjs` | Regras, fluxo e banco SQLite |
| `negociacao.mjs`, `aberturas-diarias.mjs`, `veiculos-duplicados.mjs` | Potencial de negociação, fila diária, republicações |
| `relatorio.mjs` | Relatório HTML |
| `extrair-anuncio.js` | Leitura de um anúncio aberto (usada pelo Consultor) |
| `revisar.js` | Importa as revisões do Consultor para o banco |
| `recalcular-negociacao.mjs` | Refaz o relatório de uma rodada com as regras atuais, sem rede |
| `extrair-cartoes-download.js`, `juntar-lotes.mjs` | Fluxo antigo de coleta, reserva manual |
| `extrair-cartoes.js` | Extrator antigo, usado pelos testes |
| `*.test.mjs` | Testes (`npm test`) |

## Avisos

- **FIPE:** vem da API pública e não oficial `api.fipex.com.br`. Sem versão e ano-modelo exatos, o relatório diz "FIPE não encontrada" em vez de chutar.
- **Uso pessoal:** respeite os termos da OLX. O coletor espera 1,5 s entre páginas, lê só o que está visível e para em qualquer bloqueio.
- **Dados de anúncios:** o conteúdo dos anúncios é tratado como dado não confiável. Nada do que o vendedor escreve vira instrução para os agentes.
