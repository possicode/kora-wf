import { useState, type ReactElement } from "react";
import type { WorkflowSummary } from "@possicode/kora-wf-board-contract";
import { defaultValues, missingParams, startCommand } from "../command.ts";
import { CommandBlock } from "../ui/command-block.tsx";
import { Field, Select, TextInput } from "../ui/input.tsx";
import { Modal } from "../ui/modal.tsx";

interface Props {
	workflows: WorkflowSummary[];
	workspaceRoot: string;
	onClose: () => void;
}

/** 新建运行：选工作流、填参数、复制启动指令；board 自身不执行引擎命令。 */
export function NewRunDialog({ workflows, workspaceRoot, onClose }: Props): ReactElement | null {
	const [workflowId, setWorkflowId] = useState(workflows[0]?.id ?? "");
	const workflow = workflows.find((item) => item.id === workflowId) ?? workflows[0];
	const [values, setValues] = useState(() => defaultValues(workflow?.params ?? {}));

	if (!workflow) return null;

	const selectWorkflow = (id: string) => {
		const next = workflows.find((item) => item.id === id);
		setWorkflowId(id);
		setValues(defaultValues(next?.params ?? {}));
	};

	const command = startCommand(workflow.id, workflow.params, values);
	const missing = missingParams(workflow.params, values);
	const hasParams = Object.keys(workflow.params).length > 0;

	return (
		<Modal title="新建运行" onClose={onClose}>
			<div className="space-y-4">
				<Field label="选择工作流" description={workflow.description}>
					<Select mono value={workflow.id} onChange={(event) => selectWorkflow(event.target.value)}>
						{workflows.map((item) => (
							<option key={item.id} value={item.id}>
								{item.id}
							</option>
						))}
					</Select>
				</Field>

				{hasParams && (
					<div className="space-y-3">
						{Object.entries(workflow.params).map(([key, spec]) => (
							<Field
								key={key}
								label={<span className="font-mono">{key}</span>}
								required={spec.required === true}
								description={spec.description}
							>
								<TextInput
									mono
									value={values[key] ?? ""}
									onChange={(event) => setValues({ ...values, [key]: event.target.value })}
								/>
							</Field>
						))}
					</div>
				)}

				<div>
					<CommandBlock command={command} workspaceRoot={workspaceRoot} disabled={missing.length > 0} />
					{missing.length > 0 && (
						<p className="mt-1.5 text-xs text-c11">请填写必填参数：{missing.join("、")}</p>
					)}
					<p className="mt-2 text-xs text-c08">创建成功后，engine 上报会自动把新记录加到列表里。</p>
				</div>
			</div>
		</Modal>
	);
}
