<script lang="ts">
  import { ButtonPrimitive } from "../common/ButtonPrimitive/index.js";
  import { Spinner } from "../Spinner/index.js";
  import { Content } from "./common/Content/index.js";
  import type { ButtonProps } from "./types.js";
  import "./styles.css";

  const componentCssClassName = "ds button";

  let {
    class: className,
    ref = $bindable(),
    importance = "secondary",
    anticipation,
    emphasis,
    density,
    children,
    iconLeft,
    iconRight,
    loading,
    disabled,
    ...rest
  }: ButtonProps = $props();

  // A loading button stays focusable (a natively disabled button would drop
  // keyboard focus to the document) and is instead marked aria-disabled, with
  // activation blocked here. A loading link is disabled by ButtonPrimitive,
  // which keeps it focused.
  const isBlocked = $derived(loading && !disabled && !rest.href);

  // Capturing runs this before any other click listener on the button.
  const blockActivation = (event: MouseEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
</script>

<ButtonPrimitive
  bind:ref
  class={[
    componentCssClassName,
    className,
    importance,
    anticipation,
    emphasis,
    density,
    { loading, "explicit-disabled": disabled },
  ]}
  disabled={disabled || (loading && !isBlocked)}
  {...rest}
  {...isBlocked
    ? { "aria-disabled": true, onclickcapture: blockActivation }
    : {}}
>
  <Content {iconLeft} {iconRight}>
    {@render children?.()}
  </Content>
  {#if loading}
    <span class="loader">
      <Spinner />
    </span>
  {/if}
</ButtonPrimitive>

<!-- @component
`Button` is a styled button element.

## Example Usage
```svelte
<Button density="dense" importance="primary" emphasis="branded">
  {#snippet iconLeft()}
    <Check />
  {/snippet}
  Button Text
  {#snippet iconRight()}
    <ArrowRight />
  {/snippet}
</Button>
```
-->
