import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { IconButton, Menu, MenuLabel } from "./primitives";

const storageKey = "agent-trace-theme";
const choices = [
  { value: "system", label: "Sistema", Icon: Monitor },
  { value: "light", label: "Claro", Icon: Sun },
  { value: "dark", label: "Escuro", Icon: Moon },
] as const;

type Theme = (typeof choices)[number]["value"];

function parseTheme(value: string | null | undefined): Theme {
  return value === "light" || value === "dark" ? value : "system";
}

function applyTheme(theme: Theme) {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function ThemeControl() {
  const [theme, setTheme] = useState(() => parseTheme(document.documentElement.dataset.theme));
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.storageArea !== window.localStorage || (event.key !== null && event.key !== storageKey)) return;
      const next = parseTheme(event.newValue);
      applyTheme(next);
      setTheme(next);
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const CurrentIcon = choices.find(({ value }) => value === theme)!.Icon;
  return (
    <Menu
      trigger={
        <IconButton label="Alterar tema">
          <CurrentIcon />
        </IconButton>
      }
    >
      <MenuLabel>Aparência</MenuLabel>
      <Dropdown.RadioGroup
        value={theme}
        onValueChange={(value) => {
          const next = parseTheme(value);
          applyTheme(next);
          setTheme(next);
          try {
            localStorage.setItem(storageKey, next);
          } catch {
            // O tema selecionado ainda vale para a página aberta.
          }
        }}
      >
        {choices.map(({ value, label, Icon }) => (
          <Dropdown.RadioItem className="menu-item" value={value} key={value}>
            <Icon /> {label}
            <Dropdown.ItemIndicator className="theme-selected">
              <Check />
            </Dropdown.ItemIndicator>
          </Dropdown.RadioItem>
        ))}
      </Dropdown.RadioGroup>
    </Menu>
  );
}
