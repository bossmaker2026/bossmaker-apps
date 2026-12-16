// Portal update, Dec 15, 2026. Older open items are kept, but moved to the Parent tab to be verified or deleted.
const EVID=[['Handed to the teacher','On paper, in class or at a lab','done'],['Uploaded, and I saw the confirmation','Submitted online and the page confirmed it','done'],['Finished, but not handed in yet','It is still in my bag or on my computer','todo']];
const PORTAL_1215={
  work:[
    {id:'q1',subj:'geo',due:'2026-12-16',what:'Geometry HW 23 (9:10 AM). Open it and start problem 1 tonight',kind:'homework',status:'todo'},
    {id:'q2',subj:'wh',due:'2026-12-15',what:'History A3 Day 6: still marked To Do. Open the reading instructions and do it',kind:'reading',status:'todo'},
    {id:'q3',subj:'wh',due:'2026-12-17',what:'History A3 Day 7',kind:'reading',status:'todo'},
    {id:'q4',subj:'chem',due:'2026-12-17',what:'Chemistry homework: Lewis structures',kind:'homework',status:'todo'},
    {id:'q5',subj:'poetry',due:'2026-12-16',what:'Ask the Poetry teacher to look at the essay draft (the review day was missed)',kind:'homework',status:'todo'},
    {id:'q6',subj:'poetry',due:'2026-12-18',what:'Poetry comparative essay (10:30 AM). Worth 15% of the grade',kind:'milestone',status:'todo'},
    {id:'q7',subj:'geo',due:'2026-12-18',what:'Ask the Geometry teacher whether HW 16, 18, 20, 21 and 22 can still be made up, and by when',kind:'correction',status:'todo'},
    {id:'q8',subj:'photo',due:'2026-12-18',what:'Ask the Photography teacher about the overdue shutter-speed photos',kind:'missing',status:'todo'},
    {id:'q10',subj:'chem',due:'2026-12-18',what:'Confirm the weekly Chemistry lab time and the Monday/Thursday skills workshop (1:15 to 1:45)',kind:'homework',status:'todo'},
  ],
  events:[
    {date:'2026-12-18',subj:'poetry',label:'Comparative essay due 10:30 AM (15%)'},
    {date:'2027-01-04',subj:'wh',label:'Cities Paper Step 6 due'},
    {date:'2027-01-07',subj:'geo',label:'Quiz 5'},
    {date:'2027-01-12',subj:'chem',label:'Test 3: nomenclature, geometry, polarity, intermolecular forces'},
    {date:'2027-01-19',subj:'geo',label:'Test 3'},
    {date:'2027-01-26',subj:'wh',label:'A3 Assessment'},
  ],
};
function applyPortal1215(st){const ids=new Set(PORTAL_1215.work.map(w=>w.id));const have=new Set(st.work.map(w=>w.id));let added=0,old=0;{const w=st.work.find(x=>x.id==='w23');if(w){w.due='2027-01-04';w.what='Cities Paper Step 6: Annotation #4 + tentative thesis (11:59 PM). Finish it over the break';}}
  st.work.forEach(w=>{if(!ids.has(w.id)&&w.status==='todo'&&w.due<'2026-12-12'&&!w.old){w.old=true;old++;}});
  PORTAL_1215.work.forEach(w=>{if(!have.has(w.id)){st.work.push(JSON.parse(JSON.stringify(w)));added++;}});
  if(!Array.isArray(st.events))st.events=[];st.events=st.events.filter(e=>!(e.subj==='wh'&&/Step 6/.test(e.label)&&e.date==='2026-12-15'));
  PORTAL_1215.events.forEach(e=>{if(!st.events.some(x=>x.date===e.date&&x.label===e.label))st.events.push(Object.assign({},e));});return {added,old};}
// the 30-day recovery plan, by date
function planStage(k){return k<='2026-12-18'?'This week: stop new losses. Geometry HW 23, History Days 6 and 7, the Lewis structures homework and the Poetry essay come before practice.':k<='2026-12-25'?'Break, week 1: Chemistry naming and Lewis structures, Geometry proofs, and History Step 6. Rest days are fine.':k<='2027-01-03'?'Break, week 2: molecular shapes, polarity and intermolecular forces; proofs on paper; finish History Step 6 (due Jan 4).':k<='2027-01-07'?'History Step 6 is due Jan 4. Geometry Quiz 5 is Thu Jan 7.':k<='2027-01-12'?'Chemistry Test 3 is Tue Jan 12. Do a full readiness test and leave no question blank.':k<='2027-01-26'?'Geometry Test 3 is Jan 19 and the History A3 Assessment is Jan 26.':'';}
