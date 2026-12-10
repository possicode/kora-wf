import { useState, type ReactElement } from "react";
import type { WorkflowSummary } from "@possicode/kora-wf-board-contract";
import { defaultValues, missingParams, startCommand } from "@src/utils";
import { CommandBlock, Field, Modal, Select, TextInput } from "./ui";

interface Props {
	workflows: WorkflowSummary[];
	workspaceRoot: string;
	/** 打开时默认选中的工作流；缺省用第一个。 */
	initialWorkflowId?: string;
	onClose: () => void;
}

/** 新建运行：填标题、选工作流、填参数、复制启动指令；board 自身不执行引擎命令。run 列表与工作流预览共用。 */
export function NewRunDialog({ workflows, workspaceRoot, initialWorkflowId, onClose }: Props): ReactElement | null {
	const initial = workflows.find((item) => item.id === initialWorkflowId) ?? workflows[0];
	const [workflowId, setWorkflowId] = useState(initial?.id ?? "");
	const workflow = workflows.find((item) => item.id === workflowId) ?? initial;
	const [title, setTitle] = useState("");
	const [values, setValues] = useState(() => defaultValues(initial?.params ?? {}));

	if (!workflow) return null;

	const selectWorkflow = (id: string) => {
		const next = workflows.find((item) => item.id === id);
		setWorkflowId(id);
		setValues(defaultValues(next?.params ?? {}));
	};

	const command = startCommand(workflow.id, title, workflow.params, values);
	const missing = missingParams(workflow.params, values);
	const titleMissing = title.trim() === "";
	const hasParams = Object.keys(workflow.params).length > 0;

	return (
		<Modal title="新建运行" onClose={onClose}>
			<div className="space-y-4">
				<Field label="运行标题" required description="用于在运行记录里识别这次运行，不会传给工作流。">
					<TextInput
						value={title}
						onChange={(event) => setTitle(event.target.value)}
						placeholder="例如：给周报工作流补一个发布节点"
						autoFocus
					/>
				</Field>

				<Field label="选择工作流" description={workflow.description}>
					<Select
						mono
						value={workflow.id}
						onChange={selectWorkflow}
						options={workflows.map((item) => ({ value: item.id, label: item.id }))}
					/>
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
					<CommandBlock
						command={command}
						workspaceRoot={workspaceRoot}
						disabled={titleMissing || missing.length > 0}
					/>
					{titleMissing && <p className="mt-1.5 text-xs text-c11">请填写运行标题</p>}
					{missing.length > 0 && (
						<p className="mt-1.5 text-xs text-c11">请填写必填参数：{missing.join("、")}</p>
					)}
					<p className="mt-2 text-xs text-c08">创建成功后，engine 上报会自动把新记录加到列表里。</p>
				</div>
			</div>
		</Modal>
	);
}
