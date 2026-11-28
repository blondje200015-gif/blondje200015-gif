import { writeFile } from "node:fs/promises";
function dayMs(date) {
  const value=Date.parse(date+"T00:00:00Z");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(value)||new Date(value).toISOString().slice(0,10)!==date)throw Error("Invalid calendar date");
  return value;
}
function measureStreak(calendar,asOf) {
  const end=dayMs(asOf),start=end-364*86400000;
  const dayCounts=new Map();
  for(const week of calendar.weeks)for(const day of week.contributionDays) {
    const time=dayMs(day.date);
    if(time<start||time>end)continue;
    if(dayCounts.has(time)||!Number.isSafeInteger(day.contributionCount)||day.contributionCount<0)throw Error("Invalid contribution day");
    dayCounts.set(time,day.contributionCount);
  }
  let sum=0,run=0,longest=0;
  for(let t=start;t<=end;t+=86400000) {
    const count=dayCounts.get(t)??0;sum+=count;run=count>0?run+1:0;longest=Math.max(longest,run);
  }
  if(sum!==calendar.totalContributions)throw Error("Contribution calendar total does not match the requested period");
  let current=0;
  let t=(dayCounts.get(end)??0)>0?end:end-86400000;
  while(t>=start&&(dayCounts.get(t)??0)>0){current++;t-=86400000;}
  return {date:asOf,total:sum,current,longest};
}
function renderStreak(m) {
  dayMs(m.date);
  for(const v of [m.total,m.current,m.longest])if(!Number.isSafeInteger(v)||v<0)throw Error("Invalid contribution metric");
  if(m.current>m.longest||m.longest>365||m.longest>m.total)throw Error("Inconsistent streak values");
  const cards=[["TOTAL CONTRIBUTIONS",m.total,"#39FF88"],["CURRENT STREAK",m.current+" days","#FF4FB8"],["LONGEST STREAK",m.longest+" days","#39FF88"]];
  const body=cards.map(([label,value,color],i)=>{const x=28+i*309;return `<rect x="${x}" y="62" width="286" height="92" rx="10" fill="#111722" stroke="#263044"/><text x="${x+18}" y="88" font-size="12" fill="#AAB4C2">${label}</text><text x="${x+18}" y="130" font-size="30" font-weight="700" fill="${color}">${value}</text>`}).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="205" viewBox="0 0 960 205" role="img" aria-labelledby="title desc"><title id="title">Official GitHub contribution calendar</title><desc id="desc">${m.total} contributions, current streak ${m.current} days, longest streak ${m.longest} days. Snapshot ${m.date} UTC, trailing 365 days.</desc><rect x="1" y="1" width="958" height="203" rx="16" fill="#080B12" stroke="#263044"/><g font-family="monospace"><text x="28" y="36" font-size="20" font-weight="700" fill="#FF4FB8">CONTRIBUTION ACTIVITY</text>${body}<text x="28" y="181" font-size="11" fill="#AAB4C2">GitHub GraphQL • 365-day calendar • Snapshot: ${m.date} UTC • consecutive contribution days</text></g></svg>\n`;
}
function tests(){
  const cal=(days)=>({totalContributions:days.reduce((s,d)=>s+d.contributionCount,0),weeks:[{contributionDays:days}]});
  const d=(date,contributionCount)=>({date,contributionCount});
  const one=measureStreak(cal([d("2026-11-24",3),d("2026-11-25",2),d("2026-11-27",1),d("2026-11-28",2)]),"2026-11-28");
  if(one.total!==8||one.current!==2||one.longest!==2)throw Error("Consecutive days and gaps test failed");
  const grace=measureStreak(cal([d("2026-11-26",1),d("2026-11-27",2),d("2026-11-28",0)]),"2026-11-28");
  if(grace.current!==2||grace.longest!==2)throw Error("Today grace period test failed");
  const empty=measureStreak(cal([]),"2026-11-28");
  if(empty.current!==0||empty.longest!==0||empty.total!==0)throw Error("Empty calendar test failed");
  let invalid=false;try{measureStreak({totalContributions:100,weeks:[]},"2026-11-28")}catch{invalid=true}if(!invalid)throw Error("Mismatched total test failed");
  const svg=renderStreak({date:"2026-11-28",total:289,current:11,longest:11});
  if(!svg.includes("289")||!svg.includes("11 days")||!svg.includes("2026-11-28"))throw Error("SVG metric test failed");
}
if(process.argv.includes("--test")) {
  tests();
  console.log("Contribution calendar tests passed.");
} else {
  const token=process.env.PROFILE_READ_TOKEN;
  const owner=process.env.GITHUB_REPOSITORY_OWNER;
  if(!token) {
    console.log("No authenticated profile token; preserving dated verified contribution snapshot.");
  } else {
    if(!owner||!/^[a-zA-Z0-9-]+$/.test(owner))throw Error("Invalid repository owner");
    const now=new Date(),asOf=now.toISOString().slice(0,10),from=new Date(dayMs(asOf)-364*86400000).toISOString();
    const query="query($login:String!, $from:DateTime!, $to:DateTime!) { viewer { login } user(login:$login) { login contributionsCollection(from:$from,to:$to) { contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } } } } }";
    const response=await fetch("https://api.github.com/graphql",{method:"POST",headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json","Content-Type":"application/json","User-Agent":"profile-contribution-dashboard"},body:JSON.stringify({query,variables:{login:owner,from,to:now.toISOString()}}),redirect:"error",signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw Error("GitHub contribution API failed; snapshot unchanged");
    const payload=await response.json();
    if(payload.errors?.length||payload.data?.viewer?.login?.toLowerCase()!==owner.toLowerCase()||payload.data?.user?.login?.toLowerCase()!==owner.toLowerCase())throw Error("GitHub contribution query or identity check failed; snapshot unchanged");
    const stats=measureStreak(payload.data.user.contributionsCollection.contributionCalendar,asOf);
    await writeFile("assets/contribution-streak.svg",renderStreak(stats));
    console.log("Authenticated GitHub contribution calendar snapshot generated.");
  }
}
