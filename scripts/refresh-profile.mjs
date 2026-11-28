import { writeFile } from "node:fs/promises";
function publicOwned(repos,owner) {
  return repos.filter(r=>r.private===false && r.owner?.login?.toLowerCase()===owner.toLowerCase());
}
function summarize(repos,owner,languageData) {
  const publicRepos=publicOwned(repos,owner);
  const originals=publicRepos.filter(r=>r.fork===false);
  const languages={};
  for(const repo of originals) {
    if(repo.name.toLowerCase()===owner.toLowerCase()) continue;
    for(const [language,bytes] of Object.entries(languageData[repo.name]??{})) {
      if(Number.isFinite(bytes)&&bytes>0) languages[language]=(languages[language]??0)+bytes;
    }
  }
  return {total:publicRepos.length,originals:originals.length,forks:publicRepos.length-originals.length,stars:originals.reduce((sum,r)=>sum+(r.stargazers_count??0),0),languages};
}
function escapeXml(value) {return String(value).replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c]));}
function render(m) {
  const items=[["PUBLIC REPOS",m.total],["NON-FORKS",m.originals],["FORKS",m.forks],["STARS / NON-FORKS",m.stars]];
  const colors=["#39FF88","#FF4FB8","#39FF88","#FF4FB8"];
  const entries=Object.entries(m.languages).sort((a,b)=>b[1]-a[1]).slice(0,6);
  const total=Object.values(m.languages).reduce((a,b)=>a+b,0);
  const height=entries.length?200+entries.length*32:236;
  const head=`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="${height}" viewBox="0 0 960 ${height}" role="img"><title>Public GitHub repository statistics</title><rect x="1" y="1" width="958" height="${height-2}" rx="15" fill="#080B12" stroke="#263044"/><g font-family="monospace"><text x="28" y="34" font-size="18" fill="#FF4FB8" font-weight="700">PUBLIC REPOSITORY TELEMETRY</text>`;
  const boxes=items.map(([label,value],i)=>{const x=28+i*230;return `<rect x="${x}" y="53" width="214" height="92" rx="9" fill="#111722" stroke="#263044"/><text x="${x+15}" y="78" font-size="11" fill="#AAB4C2">${label}</text><text x="${x+15}" y="121" font-size="30" fill="${colors[i]}" font-weight="700">${value}</text>`}).join("");
  const bars=entries.map(([lang,bytes],i)=>{const y=194+i*32;const pct=100*bytes/total;return `<text x="28" y="${y+13}" fill="#E6EDF3" font-size="13">${escapeXml(lang)}</text><rect x="212" y="${y}" width="575" height="15" rx="5" fill="#1C2432"/><rect x="212" y="${y}" width="${Math.max(2,575*pct/100).toFixed(1)}" height="15" rx="5" fill="${colors[i%2]}"/><text x="808" y="${y+13}" fill="#AAB4C2" font-size="12">${pct.toFixed(1)}%</text>`}).join("");
  return head+boxes+`<text x="28" y="174" fill="#39FF88" font-size="12">LANGUAGES / NON-FORK PUBLIC PROJECTS / BYTES</text>`+(entries.length?bars:`<text x="28" y="209" fill="#AAB4C2" font-size="12">No measured language data in non-fork public projects yet.</text>`)+`</g></svg>\n`;
}
function check(summarize) {
  const fixture=[{name:"project",owner:{login:"u"},private:false,fork:false,stargazers_count:2},{name:"fork",owner:{login:"u"},private:false,fork:true,stargazers_count:40},{name:"secret",owner:{login:"u"},private:true,fork:false,stargazers_count:100},{name:"other",owner:{login:"x"},private:false,fork:false,stargazers_count:300},{name:"u",owner:{login:"u"},private:false,fork:false,stargazers_count:0}];
  const result=summarize(fixture,"u",{project:{Python:20,PHP:10},fork:{C:99},secret:{PHP:100},u:{JavaScript:1000}});
  const expected={total:3,originals:2,forks:1,stars:2,languages:{Python:20,PHP:10}};
  if(JSON.stringify(result)!==JSON.stringify(expected)) throw Error("Public-only aggregation failed: "+JSON.stringify(result));
  if(JSON.stringify(summarize([],"u",{}))!==JSON.stringify({total:0,originals:0,forks:0,stars:0,languages:{}})) throw Error("Empty input failed");
}
if(process.argv.includes("--test")) {
  check(summarize);
  const svg=render({total:3,originals:2,forks:1,stars:2,languages:{"C++":50,"A&B":30}});
  if(!svg.includes("A&amp;B")||!svg.includes("62.5%")) throw Error("SVG escaping or percentage failed");
  console.log("Public-only aggregation and SVG tests passed.");
} else {
  const owner=process.env.GITHUB_REPOSITORY_OWNER;
  if(!owner||!/^[a-zA-Z0-9-]+$/.test(owner)) throw Error("Missing or invalid owner");
  const headers={Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"public-profile-dashboard"};
  if(process.env.GITHUB_TOKEN) headers.Authorization="Bearer "+process.env.GITHUB_TOKEN;
  async function api(path) {
    const res=await fetch("https://api.github.com"+path,{headers,redirect:"error",signal:AbortSignal.timeout(30000)});
    if(!res.ok) throw Error("GitHub API HTTP "+res.status);
    return await res.json();
  }
  const repos=[];
  for(let page=1;;page++) {
    const batch=await api("/users/"+owner+"/repos?type=owner&per_page=100&page="+page);
    if(!Array.isArray(batch)) throw Error("Unexpected API response");
    repos.push(...batch);
    if(batch.length<100) break;
  }
  const languageData={};
  for(const r of publicOwned(repos,owner)) {
    if(r.fork!==false || r.name.toLowerCase()===owner.toLowerCase()) continue;
    languageData[r.name]=await api("/repos/"+owner+"/"+encodeURIComponent(r.name)+"/languages");
  }
  await writeFile("assets/public-stats.svg",render(summarize(repos,owner,languageData)));
}
