// Builds dist/ from src/index.html: /, /book/, 404, sitemap, robots, security headers.
import {readFileSync as read,writeFileSync as write,mkdirSync as dir,rmSync as rm,copyFileSync as copy,existsSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {transform} from 'esbuild';

if(existsSync('.env'))process.loadEnvFile('.env');
const env=process.env,fail=m=>{console.error('Build stopped: '+m);process.exit(1)};
/* TEST=1 makes a copy for trying things out, hidden from search engines */
/* on Vercel with no SITE_URL yet, use the project's own vercel.app address */
const VERCEL=env.VERCEL_PROJECT_PRODUCTION_URL?'https://'+env.VERCEL_PROJECT_PRODUCTION_URL:'';
const TEST=env.TEST==='1',SITE=(TEST?'https://test.invalid.com':env.SITE_URL||VERCEL).replace(/\/+$/,'');
if(!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(SITE)||SITE.includes('your-domain'))fail('set SITE_URL to your https address, like https://www.7agent.com');
const wa=(env.WHATSAPP||'').replace(/\D/g,''),mail=(env.EMAIL||'').trim(),GA=(env.GA_ID||'').trim(),GSC=(env.GOOGLE_SITE_VERIFICATION||'').trim();
if(wa&&!/^\d{8,15}$/.test(wa))fail('WHATSAPP needs the country code and digits only');
if(mail&&!/^[^\s@"'<>\\]+@[^\s@"'<>\\]+\.[a-z]{2,}$/i.test(mail))fail('EMAIL is not a full address');
if(GA&&!/^G-[A-Z0-9]+$/.test(GA))fail('GA_ID should look like G-XXXXXXXXXX');
if(GSC&&!/^[\w-]+$/.test(GSC))fail('GOOGLE_SITE_VERIFICATION should be only the code');
/* the project's public address and publishable key: made to be public, so they are the defaults here */
const SB=(env.NEXT_PUBLIC_SUPABASE_URL||env.SUPABASE_URL||'https://nbohiyrryihkbdykeuwo.supabase.co').trim().replace(/\/+$/,''),SBK=(env.NEXT_PUBLIC_SUPABASE_ANON_KEY||env.SUPABASE_KEY||'sb_publishable_rYgCff2AV4WQRTxxwn_WoQ_SvTyM6kQ').trim();
if(!SB!==!SBK)fail('set both NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY');
if(SB&&!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SB))fail('NEXT_PUBLIC_SUPABASE_URL should look like https://abcdefgh.supabase.co');
/* never let a secret key into files that visitors download */
const role=k=>{try{return JSON.parse(Buffer.from(k.split('.')[1],'base64url')).role}catch{}};
if(SBK&&!SBK.startsWith('sb_publishable_')&&role(SBK)!=='anon')fail('this is not a publishable key. Never use a secret or service_role key here');
if(!wa&&!mail&&!SB)console.warn('Note: no Supabase, WHATSAPP or EMAIL set, so the forms only copy the message.');

const src=read('src/index.html','utf8');
const cut=(s,a,b,from=0)=>{const i=s.indexOf(a,from);if(i<0)fail('not found in src: '+a);const j=s.indexOf(b,i);return s.slice(i,j+b.length)};
const esc=s=>s.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
const text=s=>s.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').trim();

rm('dist',{recursive:true,force:true});dir('dist/assets',{recursive:true});dir('dist/book',{recursive:true});
const hashed=(name,ext,data)=>{const f=`/assets/${name}.${createHash('sha256').update(data).digest('hex').slice(0,10)}.${ext}`;write('dist'+f,data);return f};
const fonts={};for(const f of readdirSync('src/fonts'))fonts[f]=hashed(f.replace('.woff2',''),'woff2',read('src/fonts/'+f));
for(const f of['og.jpg','favicon.svg','apple-touch-icon.png','logo.png'])copy('src/'+f,'dist/'+f);

/* ---- styles: one minified block per page, allowed by its hash ---- */
const blocks=[...src.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m=>m[1]);
const css=async list=>(await transform(list.join('\n').replace(/,url\(https:\/\/cdn\.jsdelivr[^)]*\) format\("woff2"\)/g,'').replace(/url\(fonts\/([\w-]+\.woff2)\)/g,(_,f)=>`url(${fonts[f]})`),{loader:'css',minify:true})).code.trim();
const isBook=b=>b.includes('body.booking');
const homeCss=await css(blocks.filter(b=>!isBook(b)));
const bookCss=await css(blocks.filter(b=>isBook(b)||b.includes('@font-face')||/^\s*\.hero\{|^\s*\.copy\{/.test(b)));

/* ---- scripts: the home page and the booking page each load only their own ---- */
const scripts=[...src.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).filter(s=>!s.includes('MutationObserver'));
const target=`{whatsapp:${JSON.stringify(wa)},email:${JSON.stringify(mail)}}`,empty="{whatsapp:'',email:''}";
if(!src.includes('self.sendTo='+empty))fail('the sendTo line changed in src');
const db=`self.api={url:${JSON.stringify(SB)},key:${JSON.stringify(SBK)}}`,dbEmpty="self.api={url:'',key:''}";
if(!src.includes(dbEmpty))fail('the api line changed in src');
const asker=cut(src,'self.ask=async','\n};').replaceAll('api.','self.api.');
const reach=cut(src,'self.goodReach=',';\n').trim(),bookJs=scripts.find(s=>s.includes('Booking page'));
const js=async(name,code)=>hashed(name,'js',(await transform(code,{minify:true,target:'es2022'})).code);
/* the booking page leaves a short note for the home page, which shows it once */
const noteJs=`{const n=document.getElementById('note');let t;self.tell=m=>{clearTimeout(t);n.textContent=m;t=setTimeout(()=>n.textContent='',9000)};
try{const m=sessionStorage.getItem('note');if(m){sessionStorage.removeItem('note');tell(m)}}catch{}}`;
if(!src.includes('id="note"'))fail('the note line is missing in src');
const homeSrc=await js('home',[...scripts.filter(s=>s!==bookJs),noteJs].join('\n').replace('self.sendTo='+empty,'self.sendTo='+target).replace(dbEmpty,db));
const logoLine="$('blogo').innerHTML=document.querySelector('header .logo').innerHTML;\n";
if(!bookJs.includes(logoLine))fail('the booking logo line changed in src');
const bookSrc=await js('book',`self.sendTo=${target};${db};${asker}\n${reach}\n`+bookJs.replace(logoLine,''));
/* Analytics: starts after the page has loaded, sets no cookies unless consent is granted later */
const gaSrc=GA&&await js('analytics',`self.dataLayer=[];function gtag(){dataLayer.push(arguments)}self.gtag=gtag;
gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied'});gtag('js',new Date());gtag('config',${JSON.stringify(GA)});
addEventListener('load',()=>setTimeout(()=>{const s=document.createElement('script');s.async=true;s.src='https://www.googletagmanager.com/gtag/js?id=${GA}';document.head.append(s)},1500));`);

/* ---- page shell ---- */
const g=GA?' https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com':'';
function page({path,title,desc,css,js,ld,body,attrs='',index=!TEST}){
 const url=SITE+path,sha=createHash('sha256').update(css).digest('base64');
 const csp=`default-src 'none'; script-src 'self'${GA?' https://www.googletagmanager.com':''}; style-src 'sha256-${sha}'; style-src-attr 'unsafe-inline'; img-src 'self' data:${g}; font-src 'self'; connect-src 'self'${SB?' '+SB:''}${g}; manifest-src 'self'; base-uri 'none'; form-action 'none'`;
 return`<!DOCTYPE html>
<html lang="en"${attrs}>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
${index?`<link rel="canonical" href="${url}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta property="og:type" content="website">
<meta property="og:site_name" content="7 Agent">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="7 Agent home page: We Build AI Agents That Do Real Work">
<meta name="twitter:card" content="summary_large_image">`:'<meta name="robots" content="noindex">'}${GSC&&path=='/'?`\n<meta name="google-site-verification" content="${GSC}">`:''}
<meta name="theme-color" content="#0A0A0A">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="${fonts['jakarta.woff2']}" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${fonts['dm-sans.woff2']}" as="font" type="font/woff2" crossorigin>
<style>${css}</style>
${ld&&!TEST?`<script type="application/ld+json">${JSON.stringify(ld).replace(/</g,'\\u003c')}</script>\n`:''}${[js,gaSrc].filter(Boolean).map(f=>`<script src="${f}" defer></script>`).join('\n')}
</head>
${body}
</html>
`}

/* ---- home ---- */
const bare=s=>s.replace(/<style>[\s\S]*?<\/style>\n?/g,'').replace(/<script[\s\S]*?<\/script>\n?/g,'').replace(/\n{2,}/g,'\n');
const bookHtml=cut(src,'<section class="book"','</section>');
const logo=cut(src,'<svg viewBox="10 9 660 175"','</svg>');
const homeBody=bare(cut(src,'<body>','</body>').replace(bookHtml,'')).replaceAll('href="#book"','href="/book/"').replace(/(<a class="logo" id="foot"[^>]*>)(<\/a>)/,(_,a,b)=>a+logo+b);
const faq=[...src.matchAll(/<summary>([\s\S]*?)<\/summary><p>([\s\S]*?)<\/p>/g)].map(m=>[text(m[1]),text(m[2])]);
const org={'@type':'Organization','@id':SITE+'/#org',name:'7 Agent',url:SITE+'/',logo:SITE+'/logo.png',description:'An agency that designs, builds and looks after AI agents for teams buried in manual tasks.'};
const offers=[['AI receptionist','Answers the phone, books visits and passes difficult calls to your team.'],['AI chatbot','Answers website visitors from your own pages and hands over to a person when it is not sure.'],['Lead generation agent','Finds businesses that match the clients you want and adds them to your list.'],['Lead follow-up agent','Replies to new leads and gets them onto your calendar.'],['Content research agent','Turns a topic into a brief with sources you can check.']];
const homeTitle='AI Agent Agency for Busy Teams | 7 Agent',homeDesc=src.match(/<meta name="description" content="([^"]*)"/)[1];
write('dist/index.html',page({path:'/',title:homeTitle,desc:homeDesc,css:homeCss,js:homeSrc,body:homeBody,ld:{'@context':'https://schema.org','@graph':[org,
 {'@type':'WebSite','@id':SITE+'/#site',url:SITE+'/',name:'7 Agent',inLanguage:'en',publisher:{'@id':SITE+'/#org'}},
 ...offers.map(([name,description])=>({'@type':'Service',name,description,provider:{'@id':SITE+'/#org'},url:SITE+'/#work'})),
 {'@type':'FAQPage','@id':SITE+'/#faq',mainEntity:faq.map(([q,a])=>({'@type':'Question',name:q,acceptedAnswer:{'@type':'Answer',text:a}}))}]}}));

/* ---- booking ---- */
const bookTitle='Book a Call About AI Agents | 7 Agent',bookDesc='Pick a day and time for a 30-minute call with 7 Agent. Tell us which task slows you down and we will say honestly if an AI agent is the right fix.';
const bookBody='<body class="booking">\n'+bare(bookHtml).replace('<section class="book"','<main class="book"').replace(/<\/section>$/,'</main>').replaceAll('href="#home"','href="/"').replace(/(<a class="logo" id="blogo"[^>]*>)(<\/a>)/,(_,a,b)=>a+logo+b)+'\n</body>';
write('dist/book/index.html',page({path:'/book/',title:bookTitle,desc:bookDesc,css:bookCss,js:bookSrc,attrs:' data-page="book"',body:bookBody,ld:{'@context':'https://schema.org','@graph':[org,
 {'@type':'WebPage',url:SITE+'/book/',name:bookTitle,description:bookDesc,about:{'@id':SITE+'/#org'}},
 {'@type':'BreadcrumbList',itemListElement:[{'@type':'ListItem',position:1,name:'Home',item:SITE+'/'},{'@type':'ListItem',position:2,name:'Book a call',item:SITE+'/book/'}]}]}}));

/* ---- 404 ---- */
write('dist/404.html',page({path:'/404',title:'Page not found | 7 Agent',desc:'This page does not exist.',index:false,css:bookCss+'.lost{max-width:34em;margin:auto 0}.lost p{font-size:18px;margin:18px 0 28px}',body:`<body class="booking">\n<main class="book" id="book"><div class="btop"><a class="logo" href="/" aria-label="7 Agent, home">${logo}</a></div><div class="lost"><h1>This page doesn't exist</h1><p>The address may be old or mistyped.</p><a class="pill start" href="/">Go to the home page</a></div></main>\n</body>`}));

/* ---- crawlers ---- */
const day=new Date().toISOString().slice(0,10);
write('dist/sitemap.xml',`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['/','/book/'].map(p=>`  <url><loc>${SITE+p}</loc><lastmod>${day}</lastmod></url>`).join('\n')}\n</urlset>\n`);
write('dist/robots.txt',`User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
if(TEST){rm('dist/sitemap.xml');rm('dist/robots.txt')}

/* ---- headers for Netlify and Cloudflare Pages; vercel.json holds the same for Vercel ---- */
const vercel=JSON.parse(read('vercel.json','utf8'));
write('dist/_headers',vercel.headers.map(h=>`${h.source.replace('/(.*)','/*')}\n${h.headers.map(x=>`  ${x.key}: ${x.value}`).join('\n')}`).join('\n\n')+'\n');
console.log(`Built dist/ for ${SITE}`);
