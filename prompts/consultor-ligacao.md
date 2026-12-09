# Prompt da ligação Coletor → Consultor

No OpenBot, a rotina do Coletor tem uma **ligação** que entrega a resposta dele (a saída de `processar-coleta.mjs`) ao agente **Consultor de compras**. Este é o texto da ligação. Use um modelo bom aqui: é quem abre anúncios, olha fotos e escreve o relatório.
Troque `<PASTA>` pela pasta do repositório.

```text
Resultado da coleta diária da OLX (elétricos, particulares, Brasil). Primeira linha 'COLETA JA PROCESSADA HOJE': não faça nada e não escreva ao usuário. Primeira linha 'COLETA FALHOU': diga isso ao usuário em uma linha, com o motivo, e não abra anúncios. Primeira linha 'COLETA OK': siga a seção 'Consultor: somente o que precisa de análise' de <PASTA>\docs\COMO-RODAR.md com os dados de output\resumo-processamento.json; abra só os anúncios da lista open e importe com revisar.js. Objetivo do usuário: POTENCIAL DE NEGOCIAÇÃO para chegar a 65–78% da FIPE, não só os que já estão nessa faixa. SEM LEILÃO: não abra anúncio cujo cartão cite leilão e tire do relatório quem tiver o campo 'De leilão' ou leilão na descrição; no fim, só a contagem 'N excluídos por leilão'. Mande ao usuário o relatório ordenado por potencial (Alto, Médio, Baixo) e, dentro do nível, por pontuação (no empate, ES primeiro, depois Seal 2024/2025). Para cada anúncio: modelo/versão/ano/km/cidade-UF; preço | FIPE | % da FIPE; desconto até 78% e até 65% (R$ e %); dias no ar e reduções; sinais de vendedor motivado; pontuação; alertas; link. No topo, as baixas de preço, com o desconto que ainda falta até 78%, e os republicados. No fim: 'possível golpe' para os abaixo de 50%, os sem FIPE e 2 a 3 linhas de resumo (analisados, reportados, variação do preço médio do Seal). Dia sem open nem baixas: mensagem curta. Nunca contatar vendedores, fazer login ou clicar em links externos.
```

> "ES" e "Seal 2024/2025" são as preferências de quem montou o projeto (estado e modelo de interesse). Troque pelas suas aqui e no código (veja o README).
