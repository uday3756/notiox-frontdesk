/**
 * Lets a test call a server function directly: checks the input, then runs the real handler.
 * Use with vi.mock('@tanstack/react-start', () => import('./helpers/server-functions')).
 */
export function createServerFn() {
  let check: { parse: (value: unknown) => unknown } | undefined
  const fn = {
    validator: (schema: typeof check) => {
      check = schema
      return fn
    },
    handler: (run: (ctx: { data: unknown }) => unknown) => async (input: { data: unknown }) =>
      run({ data: check ? check.parse(input.data) : input.data }),
  }
  return fn
}
