export const evidenceFileExtensions=['pdf','png','jpg','jpeg','gif','webp','doc','docx','xls','xlsx','ppt','pptx','csv','txt'] as const;
export const evidenceFileLimit=4;
export const evidenceFileMaxBytes=5*1024*1024;
export function validateEvidenceFile(fileName:string,sizeBytes:number) {
 if(!fileName.trim()||fileName.length>200)throw Error('Choose a file with a name of at most 200 characters.');
 const extension=fileName.includes('.')?fileName.split('.').pop()!.toLowerCase():'';
 if(!evidenceFileExtensions.some(ext=>ext===extension))throw Error('That kind of file can\'t be attached -- use PDF, an image, Word, Excel, PowerPoint, CSV or TXT.');
 if(!Number.isInteger(sizeBytes)||sizeBytes<=0)throw Error('Choose a file.');
 if(sizeBytes>evidenceFileMaxBytes)throw Error('That file is too large -- 5 MB is the limit.');
}
