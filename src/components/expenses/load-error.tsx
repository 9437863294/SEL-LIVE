'use client';

/**
 * "This could not be loaded", with a way to try again. Shown instead of the page, because an empty
 * register, "no departments" or "access denied" after a failed read says something that is not true.
 */

import { RefreshCw, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export function LoadError({ what, onRetry, retrying = false }: { what: string; onRetry: () => void; retrying?: boolean }) {
  return (
    <Card role="alert" className="border-amber-500/40">
      <CardContent className="flex flex-col items-center gap-3 px-4 py-10 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/10">
          <WifiOff className="h-6 w-6 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        </span>
        <div>
          <p className="font-semibold">{what} could not be loaded</p>
          <p className="mt-0.5 text-sm text-muted-foreground">Check the connection and try again. Nothing was changed.</p>
        </div>
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={onRetry} disabled={retrying}>
          <RefreshCw className={retrying ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} aria-hidden="true" />
          Try again
        </Button>
      </CardContent>
    </Card>
  );
}
