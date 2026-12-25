import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { Agent, Change, ChangedFile, DiffLine, OrchaClient } from "../shared/contract";
import { numbered, type NumberedLine, splitPath, webLink } from "./diff";
import { timeFromNow } from "./format";
import { TryAgain } from "./TryAgain";
import { useLoad } from "./useLoad";

const COMMITS = 20;
const FILES = 12;
const LINES = 500;
/** Minified files can have one enormous line, which would freeze the page. */
const LINE_LENGTH = 2_000;

const count = (n: number) => n.toLocaleString("en");
const total = (change: Change, key: "additions" | "deletions") => change.files.reduce((sum, f) => sum + f[key], 0);
const MARK: Record<DiffLine["kind"], string> = { added: "+", removed: "−", context: " ", hunk: "" };

const Lines = memo(function Lines({ lines }: { lines: readonly NumberedLine[] }) {
  return lines.map((line, i) => (
    <code key={i} data-kind={line.kind}>
      {line.kind === "hunk" ? null : <span className="line-number">{line.number}</span>}
      {line.kind === "hunk" ? null : <span className="mark">{MARK[line.kind]}</span>}
      {line.text.length > LINE_LENGTH ? `${line.text.slice(0, LINE_LENGTH)}… (rest of the line not shown)` : line.text}
    </code>
  ));
});

function Diff({ client, agent, change, file }: { client: OrchaClient; agent: Agent; change: Change; file: ChangedFile }) {
  // A commit never changes. Uncommitted work can, even when its line counts stay the same.
  const version = change.kind === "commit" ? "" : `${agent.updatedAt}|${file.additions}|${file.deletions}`;
  const diff = useLoad(() => client.diff(agent.id, change.id, file.path), version);
  const [pages, setPages] = useState(1);
  const region = useRef<HTMLDivElement>(null);
  function showMore() {
    // The button is gone after the last part.
    if (pages + 1 >= chunks.length) region.current?.focus({ preventScroll: true });
    setPages(pages + 1);
  }
  const chunks = useMemo(() => {
    const lines = numbered(diff.value?.lines ?? []);
    return Array.from({ length: Math.ceil(lines.length / LINES) }, (_, i) => lines.slice(i * LINES, (i + 1) * LINES));
  }, [diff.value]);
  const left = chunks.slice(pages).reduce((sum, chunk) => sum + chunk.length, 0);

  return (
    <div className="file-body">
      {!diff.value && !diff.problem ? <p className="quiet">Loading changes…</p> : null}
      <TryAgain what={diff.value ? "Couldn’t refresh this file." : "Couldn’t load this file."} from={diff} />
      {diff.value && chunks.length === 0 ? <p className="quiet">No text to compare. The file may be an image, or may only have been moved or renamed.</p> : null}
      {chunks.length > 0 ? (
        <div ref={region} className="diff" role="region" aria-label={`Changes in ${file.path}`} tabIndex={0}>
          <div>{chunks.slice(0, pages).map((lines, i) => <Lines key={i} lines={lines} />)}</div>
        </div>
      ) : null}
      {left > 0 ? <button type="button" className="button" onClick={showMore}>Show more ({count(left)} lines left)</button> : null}
      {diff.value?.truncated && left === 0 ? <p className="quiet">This file is too large to show in full.</p> : null}
    </div>
  );
}

const Counts = ({ added, removed }: { added: number; removed: number }) => (
  <span className="num">
    {added > 0 ? <span className="plus">+{count(added)}</span> : null}
    {added > 0 && removed > 0 ? " " : null}
    {removed > 0 ? <span className="minus">−{count(removed)}</span> : null}
  </span>
);

function Path({ path }: { path: string }) {
  const { folder, name } = splitPath(path);
  return (
    <span className="path" title={path} dir="ltr">
      {folder ? <span className="folder">{folder}</span> : null}
      <span className="name">{folder ? <span className="folder">/</span> : null}{name}</span>
    </span>
  );
}

function ChangeSection({ change, agent, client }: { change: Change; agent: Agent; client: OrchaClient }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (all) section.current?.querySelectorAll<HTMLElement>(".file")[FILES]?.focus({ preventScroll: true });
  }, [all]);
  const files = all || change.files.length <= FILES + 3 ? change.files : change.files.filter((f, i) => i < FILES || open.has(f.path));

  function toggle(path: string) {
    const next = new Set(open);
    if (!next.delete(path)) next.add(path);
    setOpen(next);
  }

  return (
    <section ref={section} className="change" data-kind={change.kind}>
      <h3>{change.title}</h3>
      <p className="quiet num">
        {change.at ? `${timeFromNow(change.at)}, ` : ""}{change.files.length} {change.files.length === 1 ? "file" : "files"}{" "}
        <Counts added={total(change, "additions")} removed={total(change, "deletions")} />
      </p>
      {files.map((file) => (
        <div key={file.path}>
          <button type="button" className="file" aria-expanded={open.has(file.path)} onClick={() => toggle(file.path)}>
            <Path path={file.path} />
            <Counts added={file.additions} removed={file.deletions} />
          </button>
          {open.has(file.path) ? <Diff client={client} agent={agent} change={change} file={file} /> : null}
        </div>
      ))}
      {files.length < change.files.length ? <button type="button" className="link" onClick={() => setAll(true)}>Show all {change.files.length} files</button> : null}
    </section>
  );
}

export function Changes({ agent, client }: { agent: Agent; client: OrchaClient }) {
  const changes = useLoad(() => client.changes(agent.id), agent.updatedAt);
  const [shown, setShown] = useState(COMMITS);
  const list = changes.value ?? [];
  return (
    <div className="panel-scroll">
      <div className="changes">
        {agent.changes === "shared" && list.length > 0 ? <p className="notice">Other agents work in the same folder, so some of these changes may be theirs.</p> : null}
        {agent.pullRequests.length > 0 ? (
          <ul className="pull-requests" aria-label="Pull requests">
            {agent.pullRequests.map((pr) => {
              const link = webLink(pr.url);
              return (
                <li key={pr.number}>
                  {link ? <a href={link} target="_blank" rel="noreferrer">{pr.title}</a> : <span>{pr.title}</span>}
                  <span className="quiet">Pull request #{pr.number}, {pr.state}</span>
                </li>
              );
            })}
          </ul>
        ) : null}
        {!changes.value && !changes.problem ? <p className="quiet">Loading changes…</p> : null}
        <TryAgain what={changes.value ? "Couldn’t refresh the changes." : "Couldn’t load the changes."} from={changes} />
        {changes.value && list.length === 0 ? <p className="quiet">{agent.changes === "shared" ? "Other agents work in the same folder, so Orcha can’t tell which changes belong to this one." : "No code changes yet."}</p> : null}
        {list.slice(0, shown).map((change) => <ChangeSection key={change.id} {...{ change, agent, client }} />)}
        {list.length > shown ? <button type="button" className="button" onClick={() => setShown(shown + COMMITS)}>Show earlier commits</button> : null}
      </div>
    </div>
  );
}
