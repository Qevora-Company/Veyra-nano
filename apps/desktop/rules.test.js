"use strict";
const test=require("node:test"),assert=require("node:assert");
const {SITE,where,signinUrl,codeFrom,passes,uiFile}=require("./rules.js");
test("web links open in the browser and odd schemes open nowhere",()=>{
 for(const u of ["https://example.com/",SITE+"/auth/google",SITE+"/chat","mailto:a@b.co"])assert.equal(where(u),"browser");
 for(const u of ["file:///etc/passwd","javascript:alert(1)","smb://host/x","veyra-app://ui/index.html","nonsense"])assert.equal(where(u),"nowhere");
});
test("only the needed server addresses pass",()=>{
 for(const p of ["/api/chat","/api/chats/0a-1","/media/abc","/icon/example.com","/voice/ready/1","/preview"])assert.ok(passes(p),p);
 for(const p of ["/","/chat","/auth/google","/api/../chat","/api/%2e%2e/x","/previews","/v1/models","/kit/mark.js"])assert.ok(!passes(p),p);
});
test("only the app's own files are served",()=>{
 assert.equal(uiFile("/index.html"),"index.html");assert.equal(uiFile("/kit/mark.js"),"kit/mark.js");assert.equal(uiFile("/fonts/veyra-sans.woff2"),"fonts/veyra-sans.woff2");
 for(const p of ["/../main.js","/kit/../../main.js","/%2e%2e/main.js","/","/kit/","/a/b.js"])assert.equal(uiFile(p),null,p);
});
test("the sign-in link carries only a hash of the verifier",()=>{
 // Example from RFC 7636, appendix B.
 assert.equal(signinUrl("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),SITE+"/app/signin?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});
test("only a well-formed return link gives a code",()=>{
 assert.equal(codeFrom("veyra://signin?code=abcdefghijklmnop1234"),"abcdefghijklmnop1234");
 for(const u of ["veyra://other?code=abcdefghijklmnop1234","https://signin/?code=abcdefghijklmnop1234","veyra://signin?code=a%22b","veyra://signin"])assert.equal(codeFrom(u),null);
});
