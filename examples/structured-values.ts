import {
  command,
  option,
  parsers,
  positional,
  type HandlerContext,
  type InferHandlerArgs,
} from '../src';

const index = parsers.map(parsers.regex(/^[0-9]+$/), (raw) => parsers.integer.parse(raw));
const operations = parsers.enum(['trim', 'upper'], { normalizeUnknown: (raw) => raw.trim().toLowerCase() });
const transform = parsers.map(
  parsers.pair(parsers.list(index), parsers.list(operations)),
  ({ key, value }) => ({ columns: key, steps: value }),
);

const plan = command('plan', {
  about: 'Print a column selection and its ordered transformations',
  camelCaseArgs: true,
  args: [
    positional('path', parsers.string, { required: true }),
    option('select-columns', parsers.list(index, { maxItems: 4 }), { valueName: 'INDEXES' }),
    option('transform', transform, { repeatable: true, valueName: 'INDEXES=STEPS' }),
  ],
  examples: [{ args: { 'path': 'data.csv', 'select-columns': '2,0', 'transform': ['1,2=trim,upper'] } }],
  handler: (args, context): Promise<void> => printPlan(args, context),
});

async function printPlan(args: InferHandlerArgs<typeof plan>, { stdout }: HandlerContext): Promise<void> {
  const { path, selectColumns, transform } = args;
  await stdout(`${JSON.stringify({ path, selectColumns, transform })}\n`);
}

process.exitCode = await plan.run({
  formatParseError: ({ commandPath, message }) => `${commandPath.join(' ')}: ${message}\nRun 'plan --help' for usage.`,
});
