'use client';
import type {ComponentProps} from 'react';
import {Button} from '@/components/ui';
import {buttonVariants} from '@/components/ui/button';
import {cn} from '@/lib/utils';

/**
 * Board af21d85f — a button that keeps its width while it works. The shared button puts a spinner before its label, which
 * would widen it and push what stands beside it; an unseen copy holds that room from the start. The copy's label is drawn
 * from an attribute, so the page's text holds the label once.
 */
export function SteadyButton({label,variant,...props}:Omit<ComponentProps<typeof Button>,'children'|'className'|'asChild'|'size'>&{label:string}){
 return <span className="inline-grid max-w-full">
  <span aria-hidden="true" data-label={label} className={cn(buttonVariants({variant}),'invisible col-start-1 row-start-1 after:content-[attr(data-label)]')}><span className="action-spinner"/></span>
  <Button {...props} variant={variant} className="col-start-1 row-start-1">{label}</Button>
 </span>;
}
