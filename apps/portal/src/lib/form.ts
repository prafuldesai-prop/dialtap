export type FormState = { error?: string; ok?: string; secret?: string } | null;

/**
 * React resets a <form action> after every submit, which wipes what the user typed when the
 * server answers with an error. Submit through this instead to keep the fields as they are.
 */
export function submitKeeping(dispatch: (f: FormData) => void, start: (fn: () => void) => void) {
  return (e: { preventDefault(): void; currentTarget: HTMLFormElement }) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    start(() => dispatch(data));
  };
}
