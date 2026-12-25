// 已修改（Coda Artifacts）：新增文件。网页上哪些东西是点得动的。框里的手和静态样子（html-editor 的 still-fingers.ts）用同一份。见 vendor/open-artifacts/CHANGES.md。
/** 控件：指的时候算一整样，不往里分。 */
export const CONTROL = 'a[href],button,input,select,textarea,label,summary,option,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch]';
/** 点下去有自己用处的：不是空处。 */
export const USES = `${CONTROL},video,audio,[role=slider]`;
/** 光标说它点得动：会变手形，或者是点开看大图的放大镜。 */
export const HANDY = /^(?:pointer|zoom)/;
