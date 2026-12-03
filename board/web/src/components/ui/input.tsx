import type { InputHTMLAttributes, ReactElement, ReactNode, SelectHTMLAttributes } from "react";
import { cx } from "@src/utils/cx";

/** 输入控件公共样式：聚焦时边框转主色并叠主色柔光，双主题通用。 */
const controlCls = cx(
	"w-full rounded-md border border-c06 bg-c05 px-2.5 text-sm text-c07 placeholder:text-c08",
	"transition-colors duration-200",
	"focus:border-c01 focus:ring-2 focus:ring-c01/25 focus:outline-none",
);

interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
	/** 等宽字体：参数值、id 等代码感内容 */
	mono?: boolean;
}

export function TextInput({ mono = false, className, ...rest }: TextInputProps): ReactElement {
	return <input type="text" className={cx(controlCls, "h-9", mono && "font-mono", className)} {...rest} />;
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
	mono?: boolean;
}

export function Select({ mono = false, className, children, ...rest }: SelectProps): ReactElement {
	return (
		<select className={cx(controlCls, "h-9", mono && "font-mono", className)} {...rest}>
			{children}
		</select>
	);
}

interface FieldProps {
	/** 字段名（label 文本） */
	label: ReactNode;
	/** 是否必填：字段名后追加红色星号 */
	required?: boolean;
	/** 字段说明，置于控件上方 */
	description?: ReactNode;
	children: ReactNode;
}

/** 表单字段：字段名 + 说明 + 控件的纵向组合。 */
export function Field({ label, required = false, description, children }: FieldProps): ReactElement {
	return (
		<label className="block">
			<span className="flex items-center gap-1 text-[13px] text-c07">
				{label}
				{required && <span className="text-c11">*</span>}
			</span>
			{description && <span className="mt-0.5 block text-xs text-c08">{description}</span>}
			<span className="mt-1.5 block">{children}</span>
		</label>
	);
}
