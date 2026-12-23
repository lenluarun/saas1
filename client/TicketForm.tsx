import { fieldTypes, type Question } from "../shared/tickets";

export function TicketFields({
  fields = [],
  values,
  onChange,
}: {
  fields?: Question[];
  values: string[];
  onChange: (answers: string[]) => void;
}) {
  if (!fields.length) return null;
  return (
    <div className="ticket-fields">
      {fields.map(({ label, type, options, required }, i) => {
        const props = {
          required,
          value: values[i] ?? "",
          onChange: (
            e: React.ChangeEvent<
              HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
            >,
          ) => {
            const next = fields.map((_, n) => values[n] ?? "");
            next[i] = e.target.value;
            onChange(next);
          },
        };
        return (
          <label key={i}>
            {label}
            {required ? " *" : " (optional)"}
            {type === "select" ? (
              <select {...props}>
                <option value="">Choose an option</option>
                {options?.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            ) : type === "textarea" ? (
              <textarea {...props} rows={3} maxLength={500} />
            ) : (
              <input
                type={type}
                step={type === "number" ? "any" : undefined}
                {...props}
                maxLength={150}
              />
            )}
          </label>
        );
      })}
    </div>
  );
}

export function QuestionEditor({
  fields,
  onChange,
}: {
  fields: Question[];
  onChange: (fields: Question[]) => void;
}) {
  return (
    <>
      <div>
        <h3>Ticket form</h3>
        <p className="muted">
          Holder name is included. Add up to 15 questions per pass. Gate staff
          can review answers online.
        </p>
      </div>
      {fields.map((f, i) => {
        function update(patch: Partial<Question>) {
          onChange(
            fields.map((field, j) =>
              i === j ? { ...field, ...patch } : field,
            ),
          );
        }
        return (
          <fieldset key={i} className="question-editor">
            <legend>Question {i + 1}</legend>
            <label>
              Question label
              <input
                required
                maxLength={80}
                placeholder="e.g. Organisation"
                value={f.label}
                onChange={(e) => update({ label: e.target.value })}
              />
            </label>
            <label>
              Answer type
              <select
                value={f.type}
                onChange={(e) =>
                  update({
                    type: e.target.value as Question["type"],
                    options: undefined,
                  })
                }
              >
                {Object.entries(fieldTypes).map(([type, label]) => (
                  <option key={type} value={type}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {f.type === "select" && (
              <label>
                Choices, one per line
                <textarea
                  required
                  rows={3}
                  placeholder={"Standard\nVegetarian"}
                  value={f.options?.join("\n") || ""}
                  onChange={(e) =>
                    update({ options: e.target.value.split("\n") })
                  }
                />
              </label>
            )}
            <div className="actions wrap">
              <label className="required-toggle">
                <input
                  type="checkbox"
                  checked={f.required}
                  onChange={(e) => update({ required: e.target.checked })}
                />{" "}
                Required
              </label>
              {i > 0 && (
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    const next = [...fields];
                    next.splice(i, 1);
                    next.splice(i - 1, 0, f);
                    onChange(next);
                  }}
                >
                  Move up
                </button>
              )}
              <button
                className="btn"
                type="button"
                onClick={() => onChange(fields.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </div>
          </fieldset>
        );
      })}
      <button
        className="btn"
        type="button"
        disabled={fields.length >= 15}
        onClick={() =>
          onChange([...fields, { type: "text", label: "", required: false }])
        }
      >
        Add question
      </button>
    </>
  );
}
