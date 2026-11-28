import { readFile, writeFile } from "node:fs/promises";
function mergeBytes(...maps) {
  const result=Object.create(null);
  for(const map of maps) {
    if(!map || typeof map!=="object" || Array.isArray(map)) throw Error("Invalid language data");
    for(const [language,bytes] of Object.entries(map)) {
      if(!language || !Number.isSafeInteger(bytes) || bytes<0) throw Error("Invalid language byte count");
      if(bytes) {
        result[language]=(result[language]??0)+bytes;
        if(!Number.isSafeInteger(result[language])) throw Error("Language count overflow");
      }
    }
  }
  return result;
}
function eligible(repos,owner,isPrivate) {
  return repos.filter(r=>r.private===isPrivate && r.owner?.login?.toLowerCase()===owner.toLowerCase() && r.name?.toLowerCase()!==owner.toLowerCase());
}
function aggregate(maps) {
  return {repositories:maps.length,measured:maps.filter(m=>Object.values(m).some(v=>v>0)).length,bytes:mergeBytes(...maps)};
}
function combine(pub,priv) {
  return {repositories:pub.repositories+priv.repositories,measured:pub.measured+priv.measured,bytes:mergeBytes(pub.bytes,priv.bytes)};
}
function validateSnapshot(s) {
  if(!s || !/^\d{4}-\d{2}-\d{2}$/.test(s.date) || !Number.isSafeInteger(s.repositories) || !Number.isSafeInteger(s.measured) || s.measured<0 || s.repositories<s.measured) throw Error("Invalid private aggregate snapshot");
  mergeBytes(s.bytes);
  return s;
}
function escapeXml(value) {
  return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c]));
}
function render(m,privateDate) {
  const ranked=Object.entries(m.bytes).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
  const total=ranked.reduce((s,x)=>s+x[1],0);
  const visible=ranked.slice(0,18);
  if(ranked.length>18) visible.push(["Other",ranked.slice(18).reduce((s,x)=>s+x[1],0)]);
  const rows=Math.max(1,Math.ceil(visible.length/2));
  const height=155+rows*30;
  const max=ranked[0]?.[1]??1;
  const colors=["#FF4FB8","#39FF88"];
  const bars=visible.map(([name,bytes],i)=>{
    const col=Math.floor(i/rows), row=i%rows, x=28+col*464,y=101+row*30,pct=100*bytes/total;
    return `<text x="${x}" y="${y+11}" font-size="12" fill="#E6EDF3">${escapeXml(name)}</text><rect x="${x+132}" y="${y}" width="218" height="12" rx="4" fill="#202838"/><rect x="${x+132}" y="${y}" width="${Math.max(1,218*bytes/max).toFixed(1)}" height="12" rx="4" fill="${colors[col]}"/><text x="${x+436}" y="${y+11}" font-size="12" fill="#E6EDF3" text-anchor="end">${pct.toFixed(1)}%</text>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="${height}" viewBox="0 0 960 ${height}" role="img" aria-labelledby="title desc"><title id="title">Language distribution across accessible personal repositories, including forks</title><desc id="desc">Combined public and private repository language bytes, not personal authorship or skill. Private aggregate snapshot ${escapeXml(privateDate)}.</desc><rect x="1" y="1" width="958" height="${height-2}" rx="16" fill="#080B12" stroke="#263044"/><g font-family="monospace"><text x="28" y="35" font-size="21" font-weight="700" fill="#FF4FB8">LANGUAGE DISTRIBUTION</text><text x="28" y="59" font-size="12" fill="#39FF88">PUBLIC + PRIVATE / FORKS INCLUDED / CODE BYTES</text><text x="28" y="80" font-size="11" fill="#AAB4C2">${m.measured} of ${m.repositories} accessible repositories report language data; profile repository excluded</text>${bars||'<text x="28" y="115" font-size="13" fill="#AAB4C2">No reported language data.</text>'}<path d="M28 ${height-45}H932" stroke="#263044"/><text x="28" y="${height-22}" font-size="11" fill="#AAB4C2">Private snapshot: ${escapeXml(privateDate)} | Public data refreshed by GitHub Actions | Bytes, not authorship</text></g></svg>\n`;
}
function tests() {
  const r=[{name:"u",owner:{login:"u"},private:false,fork:false},{name:"own",owner:{login:"u"},private:false,fork:false},{name:"fork",owner:{login:"u"},private:false,fork:true},{name:"secret",owner:{login:"u"},private:true,fork:false},{name:"foreign",owner:{login:"other"},private:false,fork:false}];
  if(eligible(r,"u",false).map(x=>x.name).join(",")!=="own,fork")throw Error("Fork inclusion/profile exclusion test failed");
  if(eligible(r,"u",true).length!==1)throw Error("Private scope test failed");
  const m=combine(aggregate([{Python:10,"C++":5},{}]),aggregate([{HTML:20,Python:5}]));
  if(m.repositories!==3||m.measured!==2||m.bytes.Python!==15||m.bytes.HTML!==20)throw Error("Aggregation/coverage test failed");
  const svg=render({repositories:2,measured:2,bytes:{"A&B":20,Python:20}},"2026-11-28");
  if(!svg.includes("A&amp;B")||!svg.includes("50.0%")||!svg.includes("FORKS INCLUDED")||svg.includes("NaN"))throw Error("SVG test failed");
  if(!render(aggregate([]),"2026-11-28").includes("No reported language data"))throw Error("Empty state test failed");
  let rejected=false;try{mergeBytes({Python:-1})}catch{rejected=true}if(!rejected)throw Error("Invalid data accepted");
  let invalid=false;try{validateSnapshot({date:"bad",repositories:1,measured:1,bytes:{}})}catch{invalid=true}if(!invalid)throw Error("Invalid date accepted");
}
if(process.argv.includes("--test")) {
  tests();
  console.log("Fork inclusion, profile exclusion, private scope, aggregation, coverage, SVG and validation tests passed.");
} else {
  const owner=process.env.GITHUB_REPOSITORY_OWNER;
  if(!owner||!/^[a-zA-Z0-9-]+$/.test(owner)) throw Error("Missing or invalid owner");
  const snapshotPath="data/private-language-totals.json";
  const snapshot=validateSnapshot(JSON.parse(await readFile(snapshotPath,"utf8")));
  async function api(path,token) {
    const headers={Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"profile-language-dashboard"};
    if(token) headers.Authorization="Bearer "+token;
    try {
      const response=await fetch("https://api.github.com"+path,{headers,redirect:"error",signal:AbortSignal.timeout(30000)});
      if(!response.ok)throw Error("GitHub API HTTP "+response.status);
      return await response.json();
    } catch(error) {
      // Do not print private repository paths, credentials, or API responses.
      throw Error("GitHub API request failed; aggregate snapshot was not published.");
    }
  }
  async function paginated(path,token) {
    const repos=[];
    for(let page=1;;page++) {
      const separator=path.includes("?")?"&":"?";
      const batch=await api(path+separator+"per_page=100&page="+page,token);
      if(!Array.isArray(batch))throw Error("Invalid repository listing");
      repos.push(...batch);
      if(batch.length<100)break;
    }
    return repos;
  }
  async function measure(repos,token) {
    const maps=[];
    for(const r of repos)maps.push(await api("/repos/"+owner+"/"+encodeURIComponent(r.name)+"/languages",token));
    return aggregate(maps);
  }
  const publicToken=process.env.GITHUB_TOKEN;
  const publicRepos=eligible(await paginated("/users/"+owner+"/repos?type=owner",publicToken),owner,false);
  const publicStats=await measure(publicRepos,publicToken);
  let privateStats=snapshot;
  // Optional: a separately configured fine-grained, read-only metadata token.
  // The built-in GITHUB_TOKEN cannot read other private repositories.
  const privateToken=process.env.PROFILE_READ_TOKEN;
  if(privateToken) {
    const auth=await api("/user",privateToken);
    if(auth.login?.toLowerCase()!==owner.toLowerCase())throw Error("Private token must belong to the profile owner");
    const privateRepos=eligible(await paginated("/user/repos?visibility=private&affiliation=owner",privateToken),owner,true);
    if(privateRepos.length<snapshot.repositories)throw Error("Private token coverage decreased; verify repository access before replacing the snapshot");
    privateStats=validateSnapshot({date:new Date().toISOString().slice(0,10),...await measure(privateRepos,privateToken)});
  }
  const result=combine(publicStats,privateStats);
  await writeFile("assets/public-stats.svg",render(result,privateStats.date));
  if(privateToken)await writeFile(snapshotPath,JSON.stringify(privateStats,null,2)+"\n");
  console.log("Combined language statistics generated from "+result.repositories+" accessible personal repositories, without repository names.");
}
