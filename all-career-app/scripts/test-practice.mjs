import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { groupPracticeCompanies, practiceCompanyKey } from '../src/utils/practiceCompanies.ts';
import { filterPracticeProblems, mergePracticeProblems, metricScore, normalizePracticeTopics, problemStudyLevel, togglePracticeTopic } from '../src/utils/practiceFilters.ts';
import { buildPracticeTopicTree, topicBranch } from '../src/utils/practiceTopicTree.ts';

const base={query:'',difficulty:'All',topics:[],level:'All',sort:'id'};
const questions=[{id:1,title:'Two Sum',difficulty:'Easy',url:'https://leetcode.com/problems/two-sum/',topics:['Array','Hash Table']},
  {id:2,title:'Add Two Numbers',difficulty:'Medium',url:'https://leetcode.com/problems/add-two-numbers/',topics:['Linked List','Math']},
  {id:72,title:'Edit Distance',difficulty:'Medium',url:'https://leetcode.com/problems/edit-distance/',topics:['String','Dynamic Programming']}];
test('topic selection toggles off and supports several topics',()=>{
  const first=togglePracticeTopic([], 'Array');
  assert.deepEqual(togglePracticeTopic(first,'Linked List'),['Array','Linked List']);
  assert.deepEqual(togglePracticeTopic(first,'Array'),[]);
  assert.deepEqual(filterPracticeProblems(questions,{...base,topics:['Array','Linked List']}).map(p=>p.id),[1,2]);
});
test('study groups distinguish prerequisites from official problem difficulty',()=>{
  assert.deepEqual(questions.map(problemStudyLevel),['Beginner','Intermediate','Advanced']);
  assert.deepEqual(filterPracticeProblems(questions,{...base,level:'Beginner'}).map(p=>p.id),[1]);
  assert.deepEqual(filterPracticeProblems(questions,{...base,level:'Advanced',difficulty:'Medium'}).map(p=>p.id),[72]);
});
test('company aliases union problem IDs and never add overlapping counts',()=>{
  const grouped=groupPracticeCompanies([{name:'Arista Networks',problem_ids:'1,2',count:2},
    {name:'arista-networks',problem_ids:'2,3',count:2},{name:'arista',problem_ids:'3',count:1}]);
  assert.equal(grouped.length,1);assert.equal(grouped[0].name,'Arista Networks');assert.equal(grouped[0].count,3);
  assert.equal(practiceCompanyKey('Blue-Origin'),practiceCompanyKey('Blue Origin'));
});
test('unknown overlap has no invented count until unique questions are available',()=>{
  const [company]=groupPracticeCompanies([{name:'Blue Origin',count:2},{name:'Blue-Origin',count:2}]);
  assert.equal(company.count,null);
});
test('reviewed spellings use the canonical key before combining company records',()=>{
  for (const names of [['AT&T','at-t','att'],['S&P Global','spglobal']]) {
    const grouped=groupPracticeCompanies(names.map((name,index)=>({name,problem_ids:[index+1]})));
    assert.equal(grouped.length,1);assert.equal(grouped[0].count,names.length);
    assert.ok(names.every(name=>practiceCompanyKey(name)===practiceCompanyKey(grouped[0].name)));
  }
});
test('company questions inherit topics and acceptance by ID without duplication',()=>{
  const rows=mergePracticeProblems([{id:1,title:'Two Sum',frequency:60},{id:1,title:'Two Sum',frequency:90}],
    [{...questions[0],acceptance:57.96}]);
  assert.equal(rows.length,1);assert.deepEqual(rows[0].topics,['Array','Hash Table']);
  assert.equal(rows[0].frequency,90);assert.equal(rows[0].acceptance,57.96);
});
test('only valid scores are displayed on the zero-to-100 scale',()=>{
  assert.equal(metricScore(160,'frequency'),100);assert.equal(metricScore('160%','acceptance'),null);
  assert.equal(metricScore('49.45%','acceptance'),49.45);assert.equal(metricScore(null,'frequency'),null);
});
test('official Top Interview 150 has real distinct IDs, titles and plan order',()=>{
  const snapshot=JSON.parse(readFileSync(new URL('../src/data/topInterview150.json',import.meta.url),'utf8'));
  assert.equal(snapshot.source_url,'https://leetcode.com/studyplan/top-interview-150/');
  assert.equal(snapshot.problems.length,150);assert.equal(new Set(snapshot.problems.map(p=>p.id)).size,150);
  assert.equal(snapshot.problems[0].id,88);assert.equal(snapshot.problems[0].title,'Merge Sorted Array');
  assert.ok(snapshot.problems.some(p=>p.id===383));
  assert.ok(!snapshot.problems.some(p=>p.id===1929));
  const rows=mergePracticeProblems(snapshot.problems,[{id:88,acceptance:53.1,frequency:75}]);
  assert.equal(rows[0].acceptance,53.1);assert.equal(rows[0].frequency,75);
});
test('topic map separates data structures from techniques and orders learning levels',()=>{
  const tree=buildPracticeTopicTree([['Dynamic Programming',7],['String',10],['Linked List',4],['Array',12],['Two Pointers',6]]);
  assert.deepEqual(tree.map(branch=>branch.id),['structures','algorithms']);
  assert.deepEqual(tree[0].tiers.map(tier=>tier.level),['Beginner','Intermediate','Advanced']);
  assert.deepEqual(tree[0].tiers[0].topics.map(topic=>topic.name),['Array','String']);
  assert.deepEqual(tree[0].tiers[1].topics.map(topic=>topic.name),['Linked List']);
  assert.deepEqual(tree[1].tiers[1].topics.map(topic=>topic.name),['Two Pointers']);
  assert.deepEqual(tree[1].tiers[2].topics.map(topic=>topic.name),['Dynamic Programming']);
});
test('topic map retains long and unfamiliar tags exactly once with their real counts',()=>{
  const options=[['Array',5],['Persistent Data Structure',2],['A new algorithm',1],['Database',8],['Shell',3]];
  const tree=buildPracticeTopicTree(options);
  const leaves=tree.flatMap(branch=>branch.tiers.flatMap(tier=>tier.topics));
  assert.equal(leaves.length,options.length);assert.equal(new Set(leaves.map(topic=>topic.name)).size,options.length);
  assert.equal(leaves.find(topic=>topic.name==='A new algorithm').count,1);
  assert.equal(topicBranch('Persistent Data Structure'),'structures');
});
test('topic map search reaches collapsed-level topics and accepts two-pointer shorthand',()=>{
  const options=[['Array',5],['Two Pointers',8],['Dynamic Programming',6]];
  const leaves=buildPracticeTopicTree(options,'2 pointers').flatMap(branch=>branch.tiers.flatMap(tier=>tier.topics));
  assert.deepEqual(leaves,[{name:'Two Pointers',count:8}]);
  assert.equal(buildPracticeTopicTree(options,'does not exist').reduce((sum,branch)=>sum+branch.total,0),0);
});
test('composite topics and naming variants normalize before question counts are calculated',()=>{
  assert.deepEqual(normalizePracticeTopics(['Arrays; Array','Stack / Queue','Union Find','Union-Find']),['Array','Stack','Queue','Union-Find']);
  const rows=mergePracticeProblems([{id:1,title:'Example',topics:['Arrays','Array','Stack / Queue'],difficulty:'Easy',url:'https://example.test'}]);
  assert.deepEqual(rows[0].topics,['Array','Stack','Queue']);
});
