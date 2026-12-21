import type { InputHTMLAttributes, ReactElement, ReactNode } from "react";
import { cx } from "@src/utils/cx";

/** 输入控件公共样式：聚焦时边框转主色并叠主色柔光，双主题通用。 */
const controlCls = cx(
	"w-full rounded-md border border-c06 bg-c05 text-c07 placeholder:text-c08",
	"transition-colors duration-200",
	"focus:border-c01 focus:ring-2 focus:ring-c01/25 focus:outline-none",
);

type Size = "md" | "sm";

/** 尺寸 → 高度、内边距与字号；sm 用于嵌套在分组里的二级字段 */
const controlSizeCls: Record<Size, string> = {
	md: "h-9 px-2.5 text-sm",
	sm: "h-8 px-2.5 text-xs",
};

interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
	/** 等宽字体：参数值、id 等代码感内容 */
	mono?: boolean;
	/** 尺寸，默认 md */
	size?: Size;
}

export function TextInput({ mono = false, size = "md", className, ...rest }: TextInputProps): ReactElement {
	return (
		<input type="text" className={cx(controlCls, controlSizeCls[size], mono && "font-mono", className)} {...rest} />
	);
}

interface FieldProps {
	/** 字段名（label 文本） */
	label: ReactNode;
	/** 是否必填：字段名后追加红色星号 */
	required?: boolean;
	/** 字段说明，置于控件上方 */
	description?: ReactNode;
	/** 尺寸，默认 md；sm 用于分组内的二级字段（字号、间距更紧凑） */
	size?: Size;
	children: ReactNode;
}

/** 表单字段：字段名 + 说明 + 控件的纵向组合。 */
export function Field({ label, required = false, description, size = "md", children }: FieldProps): ReactElement {
	const sm = size === "sm";
	return (
		<label className="block">
			<span className={cx("flex items-center gap-1 text-c07", sm ? "text-xs font-medium" : "text-[13px]")}>
				{label}
				{required && <span className="text-c11">*</span>}
			</span>
			{description && (
				<span className={cx("mt-0.5 block text-c08", sm ? "text-[11px] leading-4" : "text-xs")}>{description}</span>
			)}
			<span className={cx("block", sm ? "mt-1" : "mt-1.5")}>{children}</span>
		</label>
	);
}
