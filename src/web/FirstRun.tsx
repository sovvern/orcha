import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Access, OrchaClient, SignIn } from "../shared/contract";
import { ACCESS_LABEL, codeLifetime, lastAccess, STEP_KEY, T3_LABEL, WHY_FULL_ACCESS } from "./access";
import { webLink } from "./diff";
import { recall, remember } from "./drafts";
import { reasonOf } from "./useLoad";

type Step = 1 | 2 | 3;
const TITLES: Record<Step, string> = { 1: "Get a code", 2: "Approve Orcha in T3 Code", 3: "Wait for Orcha to connect" };

function Choose({ signIn, access, onAccess, onStart, onBack, busy, problem }: {
  signIn: SignIn | null; access: Access; onAccess: (access: Access) => void; onStart: () => void; onBack: () => void; busy: boolean; problem: string | null;
}) {
  function submit(event: FormEvent) {
    event.preventDefault();
    onStart();
  }
  const before = signIn === null ? lastAccess() : null;
  return (
    <form onSubmit={submit}>
      {before ? <p className="notice">Orcha is no longer connected. A connection lasts 30 days, or until it is removed in T3 Code. Connect again to see your agents. Before, you had chosen {ACCESS_LABEL[before].toLowerCase()}.</p> : null}
      <fieldset className="part">
        <legend>What may Orcha do?</legend>
        <label className="choice">
          <input type="radio" name="access" checked={access === "read-only"} onChange={() => onAccess("read-only")} />
          <span>Read-only<span className="quiet">See your agents, their conversations and their code changes.</span></span>
        </label>
        <label className="choice">
          <input type="radio" name="access" checked={access === "messaging"} onChange={() => onAccess("messaging")} />
          <span>Messaging<span className="quiet">Also send messages to agents and answer their questions.</span><span className="quiet">{WHY_FULL_ACCESS}</span></span>
        </label>
      </fieldset>
      <p className="quiet">You can change this later.</p>
      {problem ? <p className="problem" role="alert">Couldn’t start connecting. {problem}</p> : null}
      <div className="setup-actions">
        <button type="submit" className="button primary" aria-disabled={busy}>{busy ? "Starting…" : problem ? "Try again" : "Continue"}</button>
        {signIn ? <button type="button" className="button" onClick={onBack}>Cancel</button> : null}
      </div>
    </form>
  );
}

function Code({ signIn, onNext }: { signIn: SignIn; onNext: () => void }) {
  const [copy, setCopy] = useState<"no" | "copied" | "refused">("no");
  const command = useRef<HTMLElement>(null);
  const lifetime = codeLifetime(signIn.codeCommand);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(signIn.codeCommand);
      setCopy("copied");
    } catch {
      getSelection()?.selectAllChildren(command.current!);
      setCopy("refused");
    }
  }

  return (
    <>
      <p>Copy this command:</p>
      <code ref={command} className="command" translate="no">{signIn.codeCommand}</code>
      <div className="setup-actions">
        <button type="button" className={copy === "no" ? "button primary" : "button"} onClick={() => void onCopy()}>{copy === "copied" ? "Copied" : "Copy command"}</button>
        <span className="sr-only" role="status">{copy === "copied" ? "Copied" : ""}</span>
      </div>
      {copy === "refused" ? <p role="alert">Your browser didn’t allow copying. The command is selected, so press Ctrl+C, or Cmd+C on a Mac.</p> : null}
      <p>Then open a terminal, paste the command and press Enter.</p>
      <ul>
        <li>On Windows, press the Windows key, type PowerShell and press Enter. Paste with Ctrl+V.</li>
        <li>On a Mac, press Cmd+Space, type Terminal and press Return. Paste with Cmd+V.</li>
      </ul>
      <p>A code appears in the terminal. {lifetime ? `It works for ${lifetime}. ` : ""}Leave that window open. The code is for T3 Code’s page in the next step, not for Orcha.</p>
      <div className="setup-actions">
        <button type="button" className={copy === "no" ? "button" : "button primary"} onClick={onNext}>I have a code</button>
      </div>
    </>
  );
}

function Approve({ signIn, onNext, onCode }: { signIn: SignIn; onNext: () => void; onCode: () => void }) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <p>You will do three things on T3 Code’s page:</p>
      <ol>
        <li>Type your code in <b>Sign-in code</b>.</li>
        <li>
          Under <b>What it may do</b>, choose <b>{T3_LABEL[signIn.access]}</b>.
          <span className="must">Auto may already be selected. Change it to {T3_LABEL[signIn.access]}.</span>
        </li>
        <li>Press <b>Approve</b>.</li>
      </ol>
      <div className="setup-actions">
        <a className={opened ? "button" : "button primary"} href={signIn.url} target="_blank" rel="noreferrer" onClick={() => setOpened(true)}>Open T3 Code’s page</a>
        <button type="button" className={opened ? "button primary" : "button"} onClick={onNext}>I’ve approved it</button>
      </div>
      <p className="quiet">The page opens in a new tab. Use it on this computer. If it doesn’t accept your code, <button type="button" className="link" onClick={onCode}>get a new code</button>.</p>
    </>
  );
}

function Wait({ signIn }: { signIn: SignIn }) {
  return (
    <>
      <p role="status">Waiting for T3 Code. Orcha notices your approval by itself and then shows your agents here. There is nothing more to do in this tab.</p>
      <p className="quiet">Nothing happening? Check that you chose {T3_LABEL[signIn.access]} and pressed Approve. You can go back to any step.</p>
    </>
  );
}

function Steps({ signIn, step, onStep, onChange, onRestart, onCancel, busy, failed }: {
  signIn: SignIn; step: Step; onStep: (step: Step) => void; onChange: () => void; onRestart: () => void; onCancel: () => Promise<void>; busy: boolean; failed: string | null;
}) {
  // A failed attempt cannot be continued, so the one thing to do is start again from the code.
  const problem = signIn.problem ?? (webLink(signIn.url) ? null : "Orcha didn’t get a page it can open.");
  const current = problem ? 1 : step;
  const heading = useRef<HTMLHeadingElement>(null);
  const [cancelFailed, setCancelFailed] = useState<string | null>(null);
  useEffect(() => heading.current?.focus(), [current, problem]);

  return (
    <>
      <p className="setup-access">{ACCESS_LABEL[signIn.access]} access <button type="button" className="link" onClick={onChange}>Change</button></p>
      <ol className="steps">
        {([1, 2, 3] as const).map((n) => (
          <li key={n} data-state={n < current ? "done" : n === current ? "current" : "later"} aria-current={n === current ? "step" : undefined}>
            <div className="step-title">
              <h3 ref={n === current ? heading : undefined} tabIndex={-1}><span className="num">{n}.</span> {TITLES[n]}</h3>
              {n < current ? <button type="button" className="link" onClick={() => onStep(n)}>Go back<span className="sr-only"> to {TITLES[n]}</span></button> : null}
            </div>
            {n !== current ? null : (
              <div className="step-body">
                {problem ? (
                  <>
                    <p className="problem" role="alert">{problem}</p>
                    <p>Orcha isn’t connected yet. Start again with a new code.</p>
                    {failed ? <p className="problem" role="alert">Couldn’t start again. {failed}</p> : null}
                    <div className="setup-actions"><button type="button" className="button primary" aria-disabled={busy} onClick={onRestart}>{busy ? "Starting…" : "Start again"}</button></div>
                  </>
                ) : n === 1 ? (
                  <Code signIn={signIn} onNext={() => onStep(2)} />
                ) : n === 2 ? (
                  <Approve signIn={signIn} onNext={() => onStep(3)} onCode={() => onStep(1)} />
                ) : (
                  <Wait signIn={signIn} />
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      {cancelFailed ? <p className="problem" role="alert">Couldn’t cancel. {cancelFailed}</p> : null}
      <div className="setup-actions">
        <button type="button" className="button" onClick={() => { setCancelFailed(null); onCancel().catch((cause: unknown) => setCancelFailed(reasonOf(cause))); }}>Cancel</button>
      </div>
    </>
  );
}

const storedStep = () => ([1, 2, 3] as const).find((n) => String(n) === recall(STEP_KEY)) ?? 1;

export function FirstRun({ signIn, client }: { signIn: SignIn | null; client: OrchaClient }) {
  const [access, setAccess] = useState<Access>(() => signIn?.access ?? "read-only");
  const [choosing, setChoosing] = useState(signIn === null);
  const [step, setStep] = useState<Step>(storedStep);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const steps = signIn !== null && !choosing ? signIn : null;

  // Everything before is gone from the page, so start keyboard and screen reader users at the top of what replaced it.
  useEffect(() => {
    if (!steps) heading.current?.focus();
  }, [steps === null]);

  function goTo(next: Step) {
    setStep(next);
    remember(STEP_KEY, String(next));
  }

  useEffect(() => {
    if (busy && signIn) setChoosing(false);
  }, [signIn]);

  async function start(wanted: Access) {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    goTo(1);
    try {
      await client.signIn(wanted);
      setChoosing(false);
    } catch (cause) {
      setFailed(reasonOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    await client.cancelSignIn();
    goTo(1);
    // Only seen when there is no earlier sign-in to return to.
    setAccess("read-only");
    setChoosing(true);
  }

  return (
    <div className="setup">
      <div>
        <h2 ref={heading} tabIndex={-1}>Connect Orcha to T3 Code</h2>
        <p className="setup-intro">Orcha shows the agents that T3 Code runs on this computer. It needs your permission first.</p>
        {steps ? (
          <Steps signIn={steps} step={step} onStep={goTo} onChange={() => { setAccess(steps.access); setFailed(null); setChoosing(true); }} onRestart={() => void start(steps.access)} onCancel={cancel} busy={busy} failed={failed} />
        ) : (
          <Choose
            signIn={signIn}
            access={access}
            onAccess={setAccess}
            onStart={() => (signIn && signIn.access === access && !signIn.problem ? setChoosing(false) : void start(access))}
            onBack={() => setChoosing(false)}
            busy={busy}
            problem={failed}
          />
        )}
      </div>
    </div>
  );
}
