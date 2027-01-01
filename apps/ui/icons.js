// Line icons, drawn on a 24 by 24 grid.
const LINES={
 pen:"M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M18.4 2.6a1 1 0 0 1 3 3l-9 9a2 2 0 0 1-.9.5l-2.9.9a.5.5 0 0 1-.6-.6l.9-2.9a2 2 0 0 1 .5-.9z",
 search:"m21 21-4.3-4.3M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
 panel:"M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M9 3v18",
 folder:"M4 20a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2z",
 spark:"M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4zM19 17v4M17 19h4",
 gear:"M9.7 4.1a2.3 2.3 0 0 1 4.6 0 2.3 2.3 0 0 0 3.3 2 2.3 2.3 0 0 1 2.4 4 2.3 2.3 0 0 0 0 3.8 2.3 2.3 0 0 1-2.4 4 2.3 2.3 0 0 0-3.3 2 2.3 2.3 0 0 1-4.6 0 2.3 2.3 0 0 0-3.3-2 2.3 2.3 0 0 1-2.4-4 2.3 2.3 0 0 0 0-3.8 2.3 2.3 0 0 1 2.4-4 2.3 2.3 0 0 0 3.3-2M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
 plus:"M5 12h14M12 5v14",up:"m5 12 7-7 7 7M12 19V5",down:"M12 5v14M19 12l-7 7-7-7",close:"M18 6 6 18M6 6l12 12",chevron:"m6 9 6 6 6-6",dots:"M5 12h.01M12 12h.01M19 12h.01",
 clip:"m16 6-8.4 8.6a2 2 0 0 0 2.8 2.8l8.4-8.6a4 4 0 1 0-5.6-5.6l-8.4 8.5a6 6 0 1 0 8.5 8.5l8.4-8.6",
 mic:"M12 19v3M19 10v2a7 7 0 0 1-14 0v-2M12 2a3 3 0 0 1 3 3v7a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3",
 wave:"M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3",
 globe:"M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20",
 brain:"M12 18V5M15 13a4.2 4.2 0 0 1-3-4 4.2 4.2 0 0 1-3 4M17.6 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.6 1.5M18 5.1a4 4 0 0 1 2.5 5.8M18 18a4 4 0 0 0 2-7.5M20 17.5A4 4 0 1 1 12 18a4 4 0 1 1-8-.5M6 18a4 4 0 0 1-2-7.5M6 5.1a4 4 0 0 0-2.5 5.8",
 page:"M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M3 9h18",play:"M7 5l12 7-12 7z",cube:"M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
 picture:"M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M11 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0M21 15l-5-5L5 21",
 code:"m16 18 6-6-6-6M8 6l-6 6 6 6",steps:"M13 6h8M13 12h8M13 18h8M3 6l2 2 3-3M3 17l2 2 3-3",chat:"M21 12a8 8 0 0 1-8 8H4l2-3.5A8 8 0 1 1 21 12",pin:"M12 17v5M9 3h6l-1 7 4 4H6l4-4z",
 copy:"M9 9h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2M3 15V5a2 2 0 0 1 2-2h10",sound:"M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14",
 save:"M12 3v12M7 10l5 5 5-5M4 21h16",again:"M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5",branch:"M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6M18 9a9 9 0 0 1-9 9",cloudoff:"M2 2l20 20M5.8 5.8A7 7 0 0 0 9 19h8.5M21.5 16.5A4.5 4.5 0 0 0 17.5 10h-1.8A7 7 0 0 0 10 5.1",
 sun:"M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4",out:"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",device:"M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M8 21h8M12 17v4"
};
const NS="http://www.w3.org/2000/svg";
export function icon(name){
 const svg=document.createElementNS(NS,"svg"),p=document.createElementNS(NS,"path");
 for(const [k,v] of Object.entries({viewBox:"0 0 24 24",class:"icon",fill:"none",stroke:"currentColor","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"}))svg.setAttribute(k,v);
 p.setAttribute("d",LINES[name]);svg.append(p);return svg;
}
for(const n of document.querySelectorAll("[data-icon]"))n.prepend(icon(n.dataset.icon));
