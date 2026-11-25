import { useState } from "react";
import { AI_PROVIDER_DEFAULTS, useAIConnectionStore, type AIProvider } from "../../../stores/ai-connection-store";

const inputClass = "mt-1.5 w-full rounded-md border border-border bg-bg-2 px-3 py-2 text-sm text-fg focus:outline-none focus:ring-1 focus:ring-accent disabled:opacity-50";

export function AIConnectionPanel({ disabled = false }: { disabled?: boolean }) {
  const connection = useAIConnectionStore();
  const isAntigravityCli = connection.provider === "antigravity-cli";
  const [probing, setProbing] = useState(false);
  const [probeMessage, setProbeMessage] = useState<string | null>(null);
  const [probeOk, setProbeOk] = useState<boolean | null>(null);
  const [cliModels, setCliModels] = useState<Array<{ id: string; label: string }>>([]);

  const handleProbeCli = async () => {
    const bridge = window.openreel?.antigravity;
    if (!bridge) {
      setProbeOk(false);
      setProbeMessage("Antigravity CLI chỉ hỗ trợ trong bản OpenReel Desktop.");
      return;
    }
    setProbing(true);
    setProbeMessage(null);
    try {
      const result = await bridge.probe(connection.baseUrl);
      setProbeOk(result.available);
      setCliModels(result.models);
      if (result.available) {
        setProbeMessage(
          result.models.length > 0
            ? `Đã kết nối (${result.cliPath}) · ${result.models.length} model sẵn sàng.`
            : `Đã kết nối (${result.cliPath}).`,
        );
      } else {
        setProbeMessage(result.error || "Không tìm thấy Antigravity CLI.");
      }
    } catch (error) {
      setProbeOk(false);
      setProbeMessage(error instanceof Error ? error.message : "Lỗi kiểm tra Antigravity CLI.");
    } finally {
      setProbing(false);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-fg-2">Provider
          <select
            aria-label="AI provider"
            className={inputClass}
            disabled={disabled}
            value={connection.provider}
            onChange={(e) => {
              const provider = e.target.value as AIProvider;
              setProbeMessage(null);
              setProbeOk(null);
              connection.configure({ provider, ...AI_PROVIDER_DEFAULTS[provider], apiKey: "" });
            }}
          >
            <option value="openai">OpenAI</option>
            <option value="anthropic">Anthropic</option>
            <option value="compatible">OpenAI compatible / local</option>
            <option value="antigravity-cli">Antigravity CLI (agy)</option>
          </select>
        </label>
        <label className="block text-fg-2">
          {isAntigravityCli ? "Model ID (để trống = mặc định CLI)" : "Model ID"}
          <input
            aria-label="AI model ID"
            list={isAntigravityCli && cliModels.length > 0 ? "agy-cli-models" : undefined}
            placeholder={isAntigravityCli ? "default (CLI)" : undefined}
            className={inputClass}
            disabled={disabled}
            value={connection.model}
            onChange={(e) => connection.configure({ model: e.target.value })}
            spellCheck={false}
          />
          {isAntigravityCli && cliModels.length > 0 && (
            <datalist id="agy-cli-models">
              {cliModels.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </datalist>
          )}
        </label>
      </div>

      <label className="block text-fg-2">
        {isAntigravityCli ? "CLI command / path" : "Base URL"}
        <input
          aria-label={isAntigravityCli ? "Antigravity CLI path" : "AI base URL"}
          className={inputClass}
          disabled={disabled}
          value={connection.baseUrl}
          onChange={(e) => connection.configure({ baseUrl: e.target.value })}
          spellCheck={false}
        />
      </label>

      {isAntigravityCli ? (
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={disabled || probing}
              onClick={() => void handleProbeCli()}
              className="rounded-md border border-border bg-bg-2 px-3 py-1.5 text-xs font-medium text-fg hover:border-accent/60 disabled:opacity-50"
            >
              {probing ? "Đang kiểm tra..." : "Kiểm tra CLI & tải danh sách model"}
            </button>
          </div>
          {probeMessage && (
            <p className={`text-[11px] ${probeOk ? "text-emerald-400" : "text-red-400"}`}>
              {probeMessage}
            </p>
          )}
          <p className="text-[11px] leading-relaxed text-fg-muted">
            Kết nối trực tiếp qua Antigravity CLI (<code>agy</code>) đã đăng nhập trên máy (chỉ hỗ trợ bản Desktop). Không cần nhập API key.
          </p>
        </div>
      ) : (
        <>
          <label className="block text-fg-2">Session API key
            <input
              aria-label="Session API key"
              type="password"
              autoComplete="off"
              className={inputClass}
              disabled={disabled}
              value={connection.apiKey}
              onChange={(e) => connection.configure({ apiKey: e.target.value })}
            />
          </label>
          {connection.apiKey && (
            <button type="button" disabled={disabled} className="text-accent underline" onClick={connection.forgetKey}>
              Forget key
            </button>
          )}
          <p className="text-[11px] leading-relaxed text-fg-muted">
            Your key stays in this tab and clears on reload. Edit requests and requested preview frames go directly to your provider. Local endpoints can work without a key.
          </p>
        </>
      )}
    </div>
  );
}
