// SPDX-License-Identifier: AGPL-3.0-only

type Draft = Readonly<{
  scope: object;
  editor: object;
  version: number;
  text: string;
}>;
type Attempt = Readonly<{
  kind: 'translate';
  draft: Draft;
  controller: AbortController;
}>;
type Decision = Attempt | { kind: 'pending' } | { kind: 'confirmed' };

function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.scope === b.scope &&
    a.editor === b.editor &&
    a.version === b.version &&
    a.text === b.text
  );
}

export class OutgoingConfirmation {
  #state: Attempt | { kind: 'ready'; draft: Draft } | null = null;

  submit(draft: Draft): Decision {
    const state = this.#state;
    if (state && sameDraft(state.draft, draft)) {
      if (state.kind === 'translate') {
        return { kind: 'pending' };
      }
      this.#state = null;
      return { kind: 'confirmed' };
    }
    this.invalidate();
    const attempt: Attempt = {
      kind: 'translate',
      draft,
      controller: new AbortController(),
    };
    this.#state = attempt;
    return attempt;
  }

  complete(attempt: Attempt, current: Draft, replace: () => Draft): boolean {
    if (this.#state !== attempt) {
      return false;
    }
    this.#state = null;
    if (!sameDraft(attempt.draft, current)) {
      return false;
    }
    this.#state = { kind: 'ready', draft: replace() };
    return true;
  }

  fail(attempt: Attempt): boolean {
    if (this.#state !== attempt) {
      return false;
    }
    this.#state = null;
    return true;
  }

  invalidate(): void {
    const state = this.#state;
    this.#state = null;
    if (state?.kind === 'translate') {
      state.controller.abort();
    }
  }
}
