import {
  command,
  option,
  parsers,
  type InferHandlerArgs,
} from '../src';

const color = option('color', parsers.enum(['auto', 'never']), {
  default: 'auto',
});
command('consumer', {
  args: [color],
  handler: ({ color }) => ({ color: color satisfies 'auto' | 'never' }),
});

const exportRows = command('export', {
  args: [option('select_ids', parsers.list(parsers.integer)), option('output-file')],
  camelCaseArgs: true,
  handler(args): void {
    writeRows(args);
  },
});

function writeRows(args: InferHandlerArgs<typeof exportRows>): void {
  args.selectIds?.[0] satisfies number | undefined;
  args.outputFile satisfies string | undefined;
  // @ts-expect-error handler names follow the command's casing policy
  type _CanonicalKey = (typeof args)['output-file'];
}

function _configure(camelCaseArgs?: true) {
  return command('export', {
    camelCaseArgs,
    args: [option('column-ids', parsers.list(parsers.integer), { required: true })],
    handler(args) {
      // @ts-expect-error the canonical key is used when the setting is undefined
      type _Ids = typeof args.columnIds;
      return 'columnIds' in args ? args.columnIds[0] : args['column-ids'][0];
    },
  });
}

// @ts-expect-error undefined is not a valid string default
option('undefined-default', parsers.string, { default: undefined });

// @ts-expect-error object defaults must be defined even without exactOptionalPropertyTypes
parsers.object({ name: { parser: parsers.string, default: undefined } });

// @ts-expect-error required arguments cannot also have defaults
option('conflicting-presence', parsers.string, { required: true, default: undefined });

// @ts-expect-error undefined is not a valid string defaultMissing value
option('undefined-default-missing', parsers.string, { defaultMissing: undefined });
