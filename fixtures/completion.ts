import {
  command,
  flag,
  option,
  parsers,
} from '../src';

export const cli = command('demo', {
  args: [
    flag('verbose', { short: 'v' }),
    option('mode', parsers.enum(['fast', 'safe']), { short: 'm' }),
  ],
});

if (import.meta.main) {
  process.exitCode = await cli.run();
}
