import { Component, type ErrorInfo, type ReactNode } from "react";

interface TownLazyBoundaryProps {
  readonly children: ReactNode;
  readonly fallback?: ReactNode;
  readonly resetKey?: string | number | null | undefined;
  readonly onError?: () => void;
}

interface TownLazyBoundaryState {
  readonly failed: boolean;
}

/**
 * Local error boundary isolating optional lazy-loaded Journey HUD chunks
 * (ProbeHoverCard, RpgDialogueHud, Docks, Film, WorldMapModal, GuildPavilionDrawer)
 * so a single chunk network failure never tears down the whole /#/journey route.
 */
export class TownLazyBoundary extends Component<TownLazyBoundaryProps, TownLazyBoundaryState> {
  override state: TownLazyBoundaryState = { failed: false };

  static getDerivedStateFromError(): TownLazyBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[town-lazy-boundary]", error, info.componentStack);
    this.props.onError?.();
  }

  override componentDidUpdate(prevProps: TownLazyBoundaryProps) {
    if (this.state.failed && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  override render() {
    if (this.state.failed) return this.props.fallback ?? null;
    return this.props.children;
  }
}
