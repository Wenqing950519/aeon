// The core words its advice for the HTTPS API ("POST /agent/v1/next"). An AI connected over MCP has
// tools instead, so the advice is rewritten to name them. Only next_steps, refusals, the submit block
// and the guide pass through here, never the contents of a task.

export const TOOL_NAMES = {
  status: 'aeon_status', next: 'next_task', act: 'submit_action', report: 'submit_report',
  lesson: 'propose_lesson', release: 'release_task', alert: 'report_alert', guide: 'read_guide',
  life_next: 'life_next', life_prepare: 'life_prepare', life_commit: 'life_commit', life_yield: 'life_yield',
};

const ANY = Object.keys(TOOL_NAMES).join('|');
const toolName = (match, operation) => TOOL_NAMES[operation];

const WORDINGS = [
  new RegExp(`\\b(?:${ANY}) \\((?:GET|POST) /agent/v1/(${ANY})\\)`, 'g'), // next (POST /agent/v1/next)
  new RegExp(`\\b(?:GET|POST)\\s+/agent/v1/(${ANY})\\b`, 'g'), //            POST /agent/v1/next
  new RegExp(`(?<=\\b(?:[Cc]all|that|then|with) )(${ANY})\\b`, 'g'), //      Call next
];

export const inToolWords = (text) => WORDINGS.reduce((done, pattern) => done.replace(pattern, toolName), text);

// A packet's submit block, as a tool call.
export const submitWithTool = ({ path, body }) => ({ tool: TOOL_NAMES[path.split('/').at(-1)], arguments: body });

// The guide, with its list of web addresses replaced by the list of tools.
export function guideForTools(guide, tools) {
  const list = tools.map(({ name, title }) => `- ${name}: ${title}`).join('\n');
  return inToolWords(guide.replace(/## Endpoints\n[\s\S]*?(?=\n## )/, () => `## Tools\n${list}\n`));
}
