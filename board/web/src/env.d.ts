/// <reference types="@rsbuild/core/types" />

declare module "*.svg" {
	export const ReactComponent: import("react").FunctionComponent<import("react").SVGProps<SVGSVGElement>>;
}
