import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkWikiLink from 'remark-wiki-link';
import rehypeKatex from 'rehype-katex';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeHighlight from 'rehype-highlight';
import { slugifyHeading, splitWikilink } from '../../shared/markdownLinks';
import { resolveAssetUrl } from '../../services/http';
import { MermaidRenderer } from '../diagrams/MermaidRenderer';
import 'katex/dist/katex.min.css';
import 'highlight.js/styles/github-dark.css';

const sanitizeSchema={...defaultSchema,protocols:{...defaultSchema.protocols,href:[...(defaultSchema.protocols?.href||[]),'mindora-page']},attributes:{...defaultSchema.attributes,code:[...(defaultSchema.attributes?.code||[]),['className',/^language-[\w-]+$/]],a:[...(defaultSchema.attributes?.a||[]),'className','title'],span:[...(defaultSchema.attributes?.span||[]),'className'],div:[...(defaultSchema.attributes?.div||[]),'className'],img:[...(defaultSchema.attributes?.img||[]),'alt','src','title']}};
function safeUrlTransform(url:string):string { if(url.startsWith('mindora-page:'))return url;if(url.startsWith('/api/attachments/'))return url;if(url.startsWith('http://127.0.0.1:')||url.startsWith('http://localhost:'))return url;if(url.startsWith('#')||url.startsWith('/'))return url;try{const parsed=new URL(url);if(['http:','https:','mailto:','tel:'].includes(parsed.protocol))return url;}catch{/* relative URLs */if(!/^[a-z][a-z0-9+.-]*:/i.test(url))return url;}return ''; }
function codeText(children:React.ReactNode):string { return React.Children.toArray(children).map((child)=>typeof child==='string'?child:typeof child==='number'?String(child):'').join(''); }
function nodeText(node:React.ReactNode):string { if(node===null||node===undefined||typeof node==='boolean')return '';if(typeof node==='string'||typeof node==='number')return String(node);if(Array.isArray(node))return node.map(nodeText).join('');if(React.isValidElement(node))return nodeText((node.props as {children?:React.ReactNode}).children);return ''; }

export const RenderMarkdown:React.FC<{markdown:string;onNavigate?:(target:string)=>void;onCreatePage?:(target:string)=>void}>=({markdown,onNavigate,onCreatePage})=>{ return <div className="markdown-rendered"><ReactMarkdown urlTransform={safeUrlTransform} remarkPlugins={[remarkGfm,remarkMath,[remarkWikiLink,{aliasDivider:'|',pageResolver:(name:string)=>[name],hrefTemplate:(target:string)=>`mindora-page:${encodeURIComponent(target)}`,wikiLinkClassName:'wikilink',newClassName:'wikilink-new'}]]} rehypePlugins={[[rehypeSanitize,sanitizeSchema],rehypeKatex,rehypeHighlight]} components={{
  h1({children,...props}){return <h1 id={slugifyHeading(nodeText(children))} {...props}>{children}</h1>;},
  h2({children,...props}){return <h2 id={slugifyHeading(nodeText(children))} {...props}>{children}</h2>;},
  h3({children,...props}){return <h3 id={slugifyHeading(nodeText(children))} {...props}>{children}</h3>;},
  h4({children,...props}){return <h4 id={slugifyHeading(nodeText(children))} {...props}>{children}</h4>;},
  h5({children,...props}){return <h5 id={slugifyHeading(nodeText(children))} {...props}>{children}</h5>;},
  h6({children,...props}){return <h6 id={slugifyHeading(nodeText(children))} {...props}>{children}</h6>;},
  a({href,children,...props}){ if(href?.startsWith('mindora-page:')){const rawTarget=decodeURIComponent(href.slice('mindora-page:'.length));const split=splitWikilink(rawTarget);return <a href={`/page/${encodeURIComponent(split.pageName)}`} className="wikilink" onClick={(event)=>{event.preventDefault();if(onNavigate)onNavigate(rawTarget);else if(onCreatePage)onCreatePage(split.pageName);}} title={rawTarget}>{children}</a>; } const external=href&&/^https?:/.test(href);return <a href={href} target={external?'_blank':undefined} rel={external?'noopener noreferrer':undefined} {...props}>{children}</a>; },
  code({className,children,...props}){const language=/language-([\w-]+)/.exec(className||'')?.[1]||'';if(language==='mermaid')return <MermaidRenderer code={codeText(children)}/>;return <code className={className} {...props}>{children}</code>;},
  pre({children,...props}){const first=React.Children.toArray(children)[0];if(React.isValidElement(first)){const childProps=first.props as {className?:string};if(childProps.className?.includes('language-mermaid'))return <>{children}</>;}return <pre {...props}>{children}</pre>;},
  img({src,alt,...props}){return <img src={resolveAssetUrl(typeof src==='string'?src:undefined)} alt={alt||''} loading="lazy" {...props}/>;},
  }}>{markdown}</ReactMarkdown></div>; };
