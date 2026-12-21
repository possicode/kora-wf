import { useState, type ReactElement } from "react";
import type { WorkflowSummary } from "@possicode/kora-wf-board-contract";
import { defaultText, defaultValues, missingParams, startCommand } from "@src/utils";
import { Badge, CommandBlock, Field, Modal, Select, TextInput } from "./ui";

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
				<section>
					<h3 className="flex items-center gap-1 text-sm font-semibold text-c07">
						标题<span className="text-c11">*</span>
					</h3>
					<p className="mt-0.5 text-xs text-c08">用于在运行记录里识别这次运行，不会传给工作流。</p>
					<TextInput
						className="mt-2.5"
						value={title}
						onChange={(event) => setTitle(event.target.value)}
						placeholder="例如：给周报工作流补一个发布节点"
						autoFocus
					/>
				</section>

				<section>
					<h3 className="text-sm font-semibold text-c07">工作流</h3>
					{workflow.description && <p className="mt-0.5 text-xs text-c08">{workflow.description}</p>}
					<Select
						className="mt-2.5"
						mono
						value={workflow.id}
						onChange={selectWorkflow}
						options={workflows.map((item) => ({ value: item.id, label: item.id }))}
					/>
				</section>

				{hasParams && (
					<section>
						<div className="flex items-center gap-2">
							<h3 className="text-sm font-semibold text-c07">参数</h3>
							<Badge size="sm">{Object.keys(workflow.params).length}</Badge>
						</div>
						<div className="mt-2.5 space-y-3 rounded-lg bg-c12 p-3">
							{Object.entries(workflow.params).map(([key, spec]) => {
								const required = spec.required === true;
								const hasDefault = Object.hasOwn(spec, "default");
								return (
									<Field
										key={key}
										size="sm"
										label={
											<span className="flex flex-wrap items-center gap-x-1.5">
												<span className="font-mono">{key}</span>
												{!required && <span className="text-[11px] font-normal text-c08">选填</span>}
												{hasDefault && (
													<span className="inline-flex items-center gap-1 text-[11px] font-normal text-c08">
														默认值
														<code className="rounded bg-c05 px-1 font-mono break-all text-c07">
															{defaultText(spec) || "（空）"}
														</code>
													</span>
												)}
											</span>
										}
										required={required}
										description={spec.description}
									>
										<TextInput
											mono
											size="sm"
											value={values[key] ?? ""}
											onChange={(event) => setValues({ ...values, [key]: event.target.value })}
										/>
									</Field>
								);
							})}
						</div>
					</section>
				)}

				<div>
					<CommandBlock
						command={command}
						workspaceRoot={workspaceRoot}
						disabled={titleMissing || missing.length > 0}
					/>
					<p className="mt-2 text-xs text-c08">创建成功后，engine 上报会自动把新记录加到列表里。</p>
				</div>
			</div>
		</Modal>
	);
}
