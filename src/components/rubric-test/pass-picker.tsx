import { useId } from "react";
import { Label } from "#/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select";
import type {
  RubricPassChoice,
  RubricTestEffort,
  RubricTestModel,
} from "#/lib/rubric-test";
import {
  RUBRIC_TEST_MODELS,
  rubricTestEffortLabel,
  rubricTestEfforts,
} from "#/lib/rubric-test";

function recommendedLabel(label: string, isRecommended: boolean): string {
  return isRecommended ? `${label} (recommended)` : label;
}

/**
 * One pass's model and effort. The effort list follows the model, and a model
 * that refuses the effort already picked falls back to the recommended one,
 * so the page never sends a pair Mantle would 400 on.
 */
export function PassPicker({
  name,
  onChange,
  recommended,
  value,
}: {
  name: "Grading" | "Review";
  onChange: (choice: RubricPassChoice) => void;
  recommended: RubricPassChoice;
  value: RubricPassChoice;
}) {
  const modelId = useId();
  const effortId = useId();
  return (
    <div className="flex flex-wrap gap-3">
      <div className="min-w-48">
        <Label className="mb-1.5" htmlFor={modelId}>
          {name} model
        </Label>
        <Select
          onValueChange={(next) => {
            const model = next as RubricTestModel;
            const effort = rubricTestEfforts(model).includes(value.effort)
              ? value.effort
              : recommended.effort;
            onChange({ model, effort });
          }}
          value={value.model}
        >
          <SelectTrigger className="w-full" id={modelId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RUBRIC_TEST_MODELS.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {recommendedLabel(
                  option.label,
                  option.id === recommended.model
                )}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-44">
        <Label className="mb-1.5" htmlFor={effortId}>
          {name} effort
        </Label>
        <Select
          onValueChange={(next) =>
            onChange({ ...value, effort: next as RubricTestEffort })
          }
          value={value.effort}
        >
          <SelectTrigger className="w-full" id={effortId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {rubricTestEfforts(value.model).map((effort) => (
              <SelectItem key={effort} value={effort}>
                {recommendedLabel(
                  rubricTestEffortLabel(effort),
                  effort === recommended.effort
                )}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
