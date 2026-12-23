export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { assertLocalDevNotPointingAtProd } = await import('@/lib/supabase/localDevGuard');
    assertLocalDevNotPointingAtProd();
  }
}