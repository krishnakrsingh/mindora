import React from 'react';

function escapeRegExp(value:string):string { return value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'); }

export const HighlightMatch:React.FC<{text:string;query:string}> = ({text,query}) => {
  const terms=[...new Set((query.match(/"[^"]+"|\S+/g)||[]).map((term)=>term.replace(/^"|"$/g,'')).filter((term)=>term.length>0).slice(0,20))].sort((a,b)=>b.length-a.length);
  if(!text||terms.length===0)return <>{text}</>;
  const regex=new RegExp(`(${terms.map(escapeRegExp).join('|')})`,'gi');
  const parts=text.split(regex);
  return <>{parts.map((part,index)=>index%2===1?<mark key={index}>{part}</mark>:<React.Fragment key={index}>{part}</React.Fragment>)}</>;
};
