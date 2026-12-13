=====================================================================
  ERROR COMMANDS
  Break and repair the ShopIQ store from the Terminal
=====================================================================

TraceIQ has NO button that breaks the store.
A person starts every break from the Terminal with one script.
TraceIQ only watches, investigates, and (after a person approves)
performs the approved recovery.


---------------------------------------------------------------------
  1. BEFORE YOU START
---------------------------------------------------------------------

  - Open Docker Desktop and wait until it is running.
  - Open Terminal and go to the project folder:

        cd ~/Desktop/CodeRed/TraceIQ

  - Run every command below from this folder.
  - The script finds Docker by itself (no PATH command needed).


---------------------------------------------------------------------
  2. THE DEMO IN 4 COMMANDS
---------------------------------------------------------------------

  Step 1  Break the store (payment code error)
          ./fault-lab/scripts/fault.sh F05

  Step 2  Place 10 test orders, so the failure shows up
          ./fault-lab/scripts/fault.sh orders 10

  Step 3  In TraceIQ (http://localhost:5173):
          Dashboard turns red
          -> Investigate this -> Create and investigate
          -> Submit decision -> Approve recovery
          -> Perform approved recovery -> Verify recovery now

  Step 4  Put everything back to normal
          ./fault-lab/scripts/fault.sh reset

  NOTE  A break shows on the Dashboard only while orders are coming
        in. Always run "orders" after a break.
        Even ONE failed order turns the Dashboard red. It stays red
        for 2 minutes after the last failure, then turns green.


---------------------------------------------------------------------
  3. ALL 10 BREAKS
---------------------------------------------------------------------

  F01  Database stopped
       Start : ./fault-lab/scripts/fault.sh F01
       Undo  : ./fault-lab/scripts/fault.sh restore-db
       Result: every order fails at once

  F02  Wrong database address (payment)
       Start : ./fault-lab/scripts/fault.sh F02
       Undo  : ./fault-lab/scripts/fault.sh clear
       Result: orders fail; payment cannot find the database

  F03  Wrong database password (payment)
       Start : ./fault-lab/scripts/fault.sh F03
       Undo  : ./fault-lab/scripts/fault.sh clear
       Result: orders fail; the database refuses the login

  F04  Payment service stopped
       Start : ./fault-lab/scripts/fault.sh F04
       Undo  : ./fault-lab/scripts/fault.sh restore-payment
       Result: orders fail after about 5 seconds

  F05  Payment code error
       Start : ./fault-lab/scripts/fault.sh F05
       Undo  : ./fault-lab/scripts/fault.sh clear
       Result: every order fails with a server error

  F06  Order service stopped
       Start : ./fault-lab/scripts/fault.sh F06
       Undo  : ./fault-lab/scripts/fault.sh restore-orders
       Result: every order fails at once

  F07  Slow payment (7 seconds)
       Start : ./fault-lab/scripts/fault.sh F07
       Undo  : ./fault-lab/scripts/fault.sh clear
       Result: orders time out after 5 seconds and fail

  F08  Slow orders (3 seconds)
       Start : ./fault-lab/scripts/fault.sh F08
       Undo  : ./fault-lab/scripts/fault.sh clear
       Result: orders work, but slowly

  F09  Slow database (2.5 seconds per step)
       Start : ./fault-lab/scripts/fault.sh F09
       Undo  : ./fault-lab/scripts/fault.sh clear
       Result: orders work, but very slowly

  F10  No free database connections (payment)
       Start : ./fault-lab/scripts/fault.sh F10
       Undo  : ./fault-lab/scripts/fault.sh clear
       Result: orders wait 3 seconds, then fail

  F01, F04 and F06 really switch off a Docker container.
  The other seven change a setting inside the running service. The
  script sends that setting from inside the container, so the secret
  lab token is never typed or shown.


---------------------------------------------------------------------
  4. HELPER COMMANDS
---------------------------------------------------------------------

  ./fault-lab/scripts/fault.sh orders 10
        Places 10 real test orders (any number from 1 to 100) and
        prints how many were paid or failed.

  ./fault-lab/scripts/fault.sh status
        Shows which store parts are running and which faults are on.

  ./fault-lab/scripts/fault.sh clear
        Turns off F02, F03, F05, F07, F08, F09 and F10.

  ./fault-lab/scripts/fault.sh restore-db
        Starts the database again (undo F01).

  ./fault-lab/scripts/fault.sh restore-payment
        Starts the payment service again (undo F04).

  ./fault-lab/scripts/fault.sh restore-orders
        Starts the order service again (undo F06).

  ./fault-lab/scripts/fault.sh reset
        Undo everything: starts every store part and turns off
        every fault.


---------------------------------------------------------------------
  5. RECOVERY INSIDE TRACEIQ
---------------------------------------------------------------------

  After a person confirms the cause and approves the recovery on the
  case page:

  F02, F03, F05, F07, F08, F09, F10
        Press "Perform approved recovery" in TraceIQ,
        or run:  ./fault-lab/scripts/fault.sh clear

  F01, F04, F06
        TraceIQ shows the command to run (for example
        ./fault-lab/scripts/fault.sh restore-db), because TraceIQ
        has no Docker access.

  Then press "Verify recovery now". TraceIQ places 5 fresh test
  orders and closes the case only if all of them pass.


---------------------------------------------------------------------
  6. EXAMPLE OUTPUT
---------------------------------------------------------------------

  $ ./fault-lab/scripts/fault.sh F05
  error_rate=1.0
  done: F05 at 12:52:58

  $ ./fault-lab/scripts/fault.sh orders 6
  Placing 6 test orders at http://localhost:8080 (3 at a time)...
  Result: 0 paid, 6 failed, average 0.0 s per order

  $ ./fault-lab/scripts/fault.sh clear
    payment: no faults
    orders:  no faults
    gateway: no faults
  done: clear at 12:52:59

=====================================================================
