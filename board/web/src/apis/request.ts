import { GENERAL_RES_CODE, type ApiResponse } from "@possicode/kora-wf-board-contract";
import { toastError } from "@src/components/ui/toast";

/** 前端自身产生的失败码，取负数以免与服务端响应码（board/contract/src/codes.ts）冲突。 */
export const CLIENT_ERROR = {
	/** 连不上 board 服务 */
	offline: -1,
	/** 响应体不是 ApiResponse */
	badResponse: -2,
	/** 请求超时 */
	timeout: -3,
} as const;

/** 扩展 fetch 请求配置，所有参数走请求体。 */
export interface RequestConfig {
	/** 单次请求超时（毫秒），默认用全局 REQUEST_TIMEOUT */
	timeout?: number;
	/** 外部取消信号；传入后由调用方接管取消，超时不再生效 */
	signal?: AbortSignal;
}

/** board 与前端同源，`/api` 直接走当前域；开发环境由 rsbuild proxy 转发 */
const API_BASE_URL = "";
/** 默认请求超时（毫秒） */
const REQUEST_TIMEOUT = 10_000;

class Request {
	private baseURL: string;
	private timeout: number;

	constructor(config: { baseURL: string; timeout: number }) {
		this.baseURL = config.baseURL;
		this.timeout = config.timeout;
	}

	/** 拼接 baseURL */
	private buildURL(url: string): string {
		return url.startsWith("http") ? url : `${this.baseURL}${url}`;
	}

	/**
	 * 一次接口调用。除 SSE（`/api/events`）外，board 接口统一 POST，参数全部走请求体；
	 * 失败提示由本层统一 Toast 处理，始终返回 `{ code, msg, data }`，不向调用方抛异常。
	 */
	public async post<T>(url: string, data: Record<string, unknown> = {}, config?: RequestConfig): Promise<ApiResponse<T>> {
		const { timeout = this.timeout, signal } = config ?? {};
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeout);

		let response: Response;
		try {
			response = await fetch(this.buildURL(url), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(data),
				signal: signal ?? controller.signal,
			});
		} catch (error) {
			const timedOut = error instanceof DOMException && error.name === "AbortError";
			const message = timedOut
				? "请求超时，请稍后重试"
				: "无法连接 board 服务，请确认 `kora-wf board` 仍在运行";
			toastError(message);
			return {
				code: timedOut ? CLIENT_ERROR.timeout : CLIENT_ERROR.offline,
				msg: message,
				data: null as T,
			};
		} finally {
			clearTimeout(timer);
		}

		const result = (await response.json().catch(() => undefined)) as ApiResponse<T> | undefined;
		if (typeof result?.code !== "number") {
			const message = `请求失败（HTTP ${response.status}）`;
			toastError(message);
			return { code: CLIENT_ERROR.badResponse, msg: message, data: null as T };
		}

		if (result.code !== GENERAL_RES_CODE.SUCCESS.code) {
			toastError(result.msg || "请求失败");
		}
		return result;
	}
}

const request = new Request({ baseURL: API_BASE_URL, timeout: REQUEST_TIMEOUT });

export default request;
