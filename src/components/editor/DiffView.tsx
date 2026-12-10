import React from 'react';
import { diffLines } from 'diff';

export const DiffView:React.FC<{original:string;proposed:string}>=({original,proposed})=>{ const parts=diffLines(original,proposed);return <div className="diff-view" aria-label="Proposed changes">{parts.map((part,index)=><pre key={index} className={part.added?'diff-added':part.removed?'diff-removed':'diff-unchanged'}>{part.added?'+ ':part.removed?'- ':'  '}{part.value}</pre>)}</div>; };
