// Função para evaluate dentro de run_script do Consultor, após abrir o anúncio.
// Só lê o DOM público. Não expande contato, não visita perfil e não segue links.
() => {
  const body=document.body.innerText;
  if(/captcha|attention required|just a moment|verifique (se|que) voc[eê]|access denied|acesso negado/i.test(document.title+' '+body))return {blocked:true,url:location.href,title:document.title};
  const text=s=>{const e=document.querySelector(s);return e?.innerText?.trim()||e?.textContent?.trim()||null;};
  const fields=Object.fromEntries([...document.querySelectorAll('.advc-detail-item__text')].map(e=>{const label=e.querySelector('.advc-detail-item__title')?.textContent.trim();return [label,label?e.textContent.slice(e.textContent.indexOf(label)+label.length).trim():null];}).filter(x=>x[0]));
  const priceTexts=[...document.querySelectorAll('.advc-price-box *')].filter(e=>!e.children.length&&/^R\$\s*[\d.,]+\s*$/.test(e.textContent.trim())).map(e=>e.textContent.trim());
  const featureNames=new Set(['De leilão','Financiado','Veículo quitado','IPVA pago','Garantia de fábrica','Aceita trocas','Repasse','Sem garantia','Único dono','Com manual','Chave reserva','Revisões feitas em concessionária']);
  const features=[...new Set([...document.querySelectorAll('.olx-core-badge')].map(e=>e.textContent.trim()).filter(t=>featureNames.has(t)))];
  const references=Object.fromEntries([...document.querySelectorAll('.advc-autos-price-reference__box')].map(e=>[e.querySelector('.advc-autos-price-reference__label')?.textContent.trim().toLowerCase(),e.querySelector('.advc-autos-price-reference__value')?.textContent.trim()]).filter(x=>x[0]));
  const photos=[...new Set([...document.querySelectorAll('img')].map(i=>i.getAttribute('src')||i.getAttribute('data-src')||'').filter(u=>/img\.olx\.com\.br\/(images|thumbs\d+x\d+)\//.test(u)))];
  const locationText=text('.advc-location');
  const profileText=text('.advc-mini-profile__account-data-stack');
  const accountText=text('.advc-mini-profile__account-data-wrapper');
  const title=text('.advc-adview-section__title');
  const description=text('[data-section="description"]');
  return {id:location.pathname.match(/-(\d{8,})$/)?.[1]??null,url:location.href,capturedAt:new Date().toISOString(),title,description,fields,features,priceText:priceTexts.at(-1)??null,oldPriceText:priceTexts.length>1?priceTexts.at(-2):null,displayedPublishedAt:body.match(/\b\d{2}\/\d{2}\s+às\s+\d{2}:\d{2}/)?.[0]??null,locationText,olxFipeText:references['preço fipe']??null,olxAverageText:references['preço médio olx']??null,account:{verification:text('.advc-mini-profile__overtitle'),since:(profileText||body).match(/Na OLX desde\s+([a-zçã]+(?: de)?\s+\d{4})/i)?.[1]??null,response:(profileText||body).match(/Responde em\s+([+<>\d]+\s*(?:h|min|horas?|minutos?))/i)?.[1]??null,nickname:text('.advc-nano-profile__user-nickname')??accountText?.split('\n')?.[1]??null},photos,bodyWarnings:body.match(/an[uú]ncio (?:n[aã]o est[aá]|indispon[ií]vel)|an[uú]ncio foi removido|esse an[uú]ncio n[aã]o est[aá]/i)?.[0]??null};
}
