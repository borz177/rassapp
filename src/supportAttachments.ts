export interface SupportAttachment {id:string;name:string;size:number;mime:string;isImage:boolean}
export const SUPPORT_MAX_FILES=5;
export const SUPPORT_MAX_FILE=10*1024*1024;
export const SUPPORT_MAX_TOTAL=20*1024*1024;
export const supportFileSize=(bytes:number)=>bytes<1024?`${bytes} Б`:bytes<1024*1024?`${Math.ceil(bytes/1024)} КБ`:`${(bytes/1024/1024).toLocaleString('ru-RU',{maximumFractionDigits:1})} МБ`;
export function supportFilesError(files:File[]):string{
 if(files.length>SUPPORT_MAX_FILES)return 'Можно прикрепить до 5 файлов.';
 if(files.some(file=>!file.size))return 'Пустой файл нельзя отправить.';
 if(files.some(file=>file.size>SUPPORT_MAX_FILE))return 'Каждый файл — не больше 10 МБ.';
 if(files.reduce((sum,file)=>sum+file.size,0)>SUPPORT_MAX_TOTAL)return 'Общий размер файлов — не больше 20 МБ.';
 return '';
}
