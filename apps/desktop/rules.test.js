"use strict";
const test=require("node:test"),assert=require("node:assert");
const {SITE,where,signinUrl,codeFrom}=require("./rules.js");
test("the site and email check stay in the app",()=>{
 for(const p of ["/chat","/projects","/auth/email","/verify-email?state=x"])assert.equal(where(SITE+p),"app");
 assert.equal(where("https://team.cloudflareaccess.com/cdn-cgi/access/login"),"app");
});
test("Google and GitHub sign-in go to the browser",()=>{
 assert.equal(where(SITE+"/auth/google"),"signin");assert.equal(where(SITE+"/auth/github"),"signin");
});
test("other sites open in the browser and odd schemes open nowhere",()=>{
 assert.equal(where("https://example.com/"),"browser");
 assert.equal(where(SITE+".evil.example/chat"),"browser");
 assert.equal(where("https://cloudflareaccess.com.evil.example/"),"browser");
 for(const u of ["file:///etc/passwd","javascript:alert(1)","smb://host/x","nonsense"])assert.equal(where(u),"nowhere");
});
test("the sign-in link carries only a hash of the verifier",()=>{
 // Example from RFC 7636, appendix B.
 assert.equal(signinUrl("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),SITE+"/app/signin?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});
test("only a well-formed return link gives a code",()=>{
 assert.equal(codeFrom("veyra://signin?code=abcdefghijklmnop1234"),"abcdefghijklmnop1234");
 for(const u of ["veyra://other?code=abcdefghijklmnop1234","https://signin/?code=abcdefghijklmnop1234","veyra://signin?code=a%22b","veyra://signin"])assert.equal(codeFrom(u),null);
});
