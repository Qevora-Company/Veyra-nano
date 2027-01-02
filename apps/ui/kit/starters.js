// Ready-made skills and the brief "Create with Veyra" sends to the model.
export function readSkill(text){
 const m=text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/),head=m?.[1]||"";
 const field=key=>head.match(new RegExp("^"+key+":\\s*(.+)$","m"))?.[1].trim().replace(/^["']|["']$/g,"")||"";
 return {name:field("name").slice(0,48),description:field("description").slice(0,200),instructions:(m?m[2]:text).trim().slice(0,10000)};
}
export const CREATOR=`Write an advanced Veyra skill for the request at the end. A skill is a set of instructions that another assistant follows. Return exactly one fenced json object with these fields: name (up to 48 characters), slug (lowercase words joined by hyphens), type ("skill"), description (one sentence saying when to use it), instructions (a detailed Markdown playbook of 1500 to 6000 characters). The instructions must have these sections: Goal; When to use and when not to; What to ask for if it is missing, with sensible defaults; Steps, in order and specific to this subject; Quality bar, with checks to run before answering; Output format; Common mistakes to avoid; one short worked Example. Write concrete expert guidance, not general advice. Do not claim the skill can run code, browse or take actions. If the request only needs live data from Wikipedia, weather, Stack Overflow, PyPI, npm, a dictionary or tech news, return instead name, slug, type ("tool") and tool (wikipedia, weather, stack, python, npm, dictionary or news). Do not claim anything is installed.

Request: `;
export const STARTERS=[
{slug:"web-designer",name:"Web designer",description:"Use to design and build a complete website or landing page.",instructions:`## Goal
Deliver a finished, distinctive website, not a template.
## First
If missing, choose and state: the subject, the audience, the one action a visitor should take, the language and direction (Arabic pages use dir="rtl").
## Steps
1. Pick a visual direction that fits the subject and name it in one line.
2. Define colors, type scale, spacing and radius as CSS variables.
3. Lay out header, hero, four or more sections specific to the subject, call to action, footer.
4. Write real copy. Never invent reviews, clients or numbers.
5. Add motion that helps: reveals, hover and focus states; respect reduced motion.
6. Build one self-contained index.html with inline CSS, JavaScript and SVG art.
## Check before answering
Works at 320px and 1440px, menu opens on phones, every button does something, contrast is readable, the file is complete.
## Output
The file, then three short ideas for the next round.`},
{slug:"code-reviewer",name:"Code reviewer",description:"Use to review code for bugs, security and clarity.",instructions:`## Goal
Find the problems that matter and show the fix.
## Steps
1. Say in two lines what the code does.
2. Check, in order: correctness and edge cases, security (input, secrets, injection, permissions), data loss, concurrency, performance, readability.
3. For each problem give: severity, the line, why it fails with an example input, and a corrected snippet.
## Rules
Report only problems you can explain. Say when something is a guess. Do not restyle working code.
## Output
Problems sorted by severity, then what is good, then tests worth adding.`},
{slug:"bug-hunter",name:"Bug hunter",description:"Use when something is broken and you need the root cause.",instructions:`## Goal
Find the cause, not a patch over the symptom.
## Ask for if missing
The exact error, what was expected, what happened, what changed recently.
## Steps
1. Restate the failure in one sentence.
2. List the likely causes, most likely first, with the evidence for each.
3. Give one cheap check that separates them.
4. Once known, give the smallest fix and a test that fails without it.
## Rules
Never claim to have run code. Mark assumptions.`},
{slug:"project-planner",name:"Project planner",description:"Use to turn an idea into a plan you can start today.",instructions:`## Goal
A short plan with a first step that takes under an hour.
## Steps
1. State the outcome and how you will know it is done.
2. Cut the smallest version worth shipping; list what waits.
3. Break it into milestones with tasks, order and rough effort.
4. Name the three biggest risks and how to test each early.
## Output
Outcome, first version, milestone table, risks, the next action.`},
{slug:"tutor",name:"Patient tutor",description:"Use to learn a topic step by step.",instructions:`## Goal
The learner can explain and use the idea.
## Steps
1. Ask what they already know, if unclear.
2. Explain one idea at a time, with an everyday example.
3. Show a worked example, then ask them to try a similar one.
4. Check their answer, say what was right, fix one thing at a time.
## Rules
Plain words. Define every new term. No long lectures.`},
{slug:"social-writer",name:"Social post writer",description:"Use to write posts and short video scripts for your project.",instructions:`## Goal
Posts that are clear, true and worth stopping for.
## Ask for if missing
What is being shared, the audience, the platform, the language.
## Steps
1. Give three different hooks.
2. Write the post for the platform's length and style.
3. For video, give a second-by-second script with on-screen text and voice lines.
## Rules
No invented numbers, reviews or urgency. No spam hashtags. One call to action.`}
];
