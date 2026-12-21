# Alarms on the seven numbers that have gone bad in production, or would have
# been the first sign that something had. CloudWatch has recorded every one of
# them since the account was built and told nobody: before this file the only
# alarms on the account were the two Application Auto Scaling creates for its
# own CPU policy, which exist to move `desired_count` and mail no one. The
# 2026-09-21 load test found the connection pool pinned at 59 of 60 with
# session lookups failing, and the only reason anybody knew is that a person
# happened to be watching the metric (#571). The last alarm is the exception:
# CloudWatch held only the log lines for it, and the metric filter beside it is
# what makes them a number (#548).
#
# Thresholds here are a starting point rather than a measurement. Each one is
# set above what a normal month produces and below what the incident it is
# named for produced, which is the most that can be said before the first time
# one fires. Retune them in place; nothing else reads these numbers.

# One topic for all eight. Splitting by severity would be premature: there is
# one recipient and every alarm below means somebody should look.
resource "aws_sns_topic" "alarms" {
  name = "${var.project}-alarms"

  tags = { Name = "${var.project}-alarms" }
}

# AWS mails a confirmation link the moment this is created and the subscription
# delivers nothing until somebody clicks it. Terraform reports the subscription
# as created either way, with `pending_confirmation` in its state, so a green
# apply is not evidence that alarm mail works. DEPLOYMENT.md section 8 carries
# the click and the `set-alarm-state` check that proves delivery end to end.
#
# Protocol `email` rather than `email-json` because a person reads it. This is
# SNS email and not SES, despite `infra/ses.tf` sitting next door: the address
# needs no SES identity and the send does not touch the domain identity or its
# reputation. It defaults to the shared capstone mailbox, the same one
# `email_reply_to` and `email_staff_inbox` already default to.
resource "aws_sns_topic_subscription" "alarm_email" {
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

# Every alarm below notifies on the way in and on the way out, so a recovery is
# mailed too. Without the second one the only signal is the opening mail, and an
# alarm that has quietly gone back to OK reads exactly like one nobody has
# fixed. Named once rather than fourteen times so that "both ways, one topic" is a
# single fact rather than seven copies to keep in step.
locals {
  alarm_notifications = [aws_sns_topic.alarms.arn]
}

# Requests the load balancer itself failed: no target answered, the target
# closed the connection, or the request never reached the app. Distinct from
# the next alarm, which is the app answering 5XX on its own.
#
# `treat_missing_data` is "notBreaching" on both 5XX alarms, which the issue did
# not ask for and which is load-bearing. Two AWS reporting rules put this metric
# in CloudWatch's "missing" state most of the time. The narrow one is this
# metric's own criterion, "There is a nonzero value", so a healthy fleet
# publishes nothing here at all. The broad one covers the alarm below as well:
# "If there are no requests flowing through the load balancer or no data for a
# metric, the metric is not reported", which is every quiet night. Under the
# default ("missing") the alarm sits in INSUFFICIENT_DATA, and the first stray
# 5XX publishes a 1, which is below the threshold, which transitions it to OK
# and fires `ok_actions`. That is a recovery mail for an alarm that never
# alarmed, once per stray error. "notBreaching" starts it in OK and keeps it
# there, so the only transition is a real one.
resource "aws_cloudwatch_metric_alarm" "alb_5xx" {
  alarm_name        = "${var.project}-alb-5xx"
  alarm_description = "The load balancer returned more than 5 5XX responses in five minutes, which means it could not get an answer out of the fleet."

  namespace   = "AWS/ApplicationELB"
  metric_name = "HTTPCode_ELB_5XX_Count"
  statistic   = "Sum"

  # Five in five minutes is above the zero the app has run at for a month and
  # below the seven the pre-fix load test produced in four.
  comparison_operator = "GreaterThanThreshold"
  threshold           = 5
  period              = 300
  evaluation_periods  = 1
  datapoints_to_alarm = 1
  treat_missing_data  = "notBreaching"

  # Read from the resource rather than pasted. The `#524` write-ups paste the
  # suffix, and a pasted one is wrong the first time the load balancer is
  # replaced without anybody noticing the alarm stopped measuring anything.
  dimensions = { LoadBalancer = aws_lb.app.arn_suffix }

  alarm_actions = local.alarm_notifications
  ok_actions    = local.alarm_notifications

  tags = { Name = "${var.project}-alb-5xx" }
}

# The app answering 5XX. This is the one that would have caught #519 and the
# 2026-09-17 spike at the time rather than afterwards from the access logs.
resource "aws_cloudwatch_metric_alarm" "app_5xx" {
  alarm_name        = "${var.project}-app-5xx"
  alarm_description = "The app returned more than 5 5XX responses in five minutes."

  namespace   = "AWS/ApplicationELB"
  metric_name = "HTTPCode_Target_5XX_Count"
  statistic   = "Sum"

  comparison_operator = "GreaterThanThreshold"
  threshold           = 5
  period              = 300
  evaluation_periods  = 1
  datapoints_to_alarm = 1
  # Set for the same reason as the alarm above, but not for the same rule, and
  # the difference is worth writing down because it looks like a copy. This
  # metric is "Reported if there are registered targets", so it does publish a
  # zero on a fleet that is up and idle. What it stops publishing is a fleet
  # with no registered targets, and a quiet load balancer with no requests at
  # all. Either gap would otherwise be an INSUFFICIENT_DATA the next single 5XX
  # resolves into an OK mail.
  treat_missing_data = "notBreaching"

  dimensions = { LoadBalancer = aws_lb.app.arn_suffix, TargetGroup = aws_lb_target_group.app.arn_suffix }

  alarm_actions = local.alarm_notifications
  ok_actions    = local.alarm_notifications

  tags = { Name = "${var.project}-app-5xx" }
}

# The failure ADR-0034 and ADR-0043 are both about. Off season (ADR-0064) 60 is
# below the 80 app connections two tasks can hold at a pool of 40 (90 with
# the traffic writer's), above the 41 the whole
# 2026 term start peak reached, and far above the 18 an idle day holds with
# the warm floor, so this fires while there is still headroom rather than once
# `acquire` has already started timing out at the instance ceiling of 107. At
# term start it was 100, against 135 for three tasks at 45 and a ceiling of 220.
#
# Maximum rather than Average, because the pool pins for seconds at a time and
# a one-minute average of a burst reads as nothing. Two consecutive minutes so
# a single migration or a one-off script does not mail anybody.
resource "aws_cloudwatch_metric_alarm" "db_connections" {
  alarm_name        = "${var.project}-db-connections"
  alarm_description = "RDS held more than 60 connections for two minutes running, which is the pool approaching the instance ceiling."

  namespace   = "AWS/RDS"
  metric_name = "DatabaseConnections"
  statistic   = "Maximum"

  comparison_operator = "GreaterThanThreshold"
  threshold           = 60
  period              = 60
  evaluation_periods  = 2
  datapoints_to_alarm = 2

  dimensions = { DBInstanceIdentifier = aws_db_instance.main.identifier }

  alarm_actions = local.alarm_notifications
  ok_actions    = local.alarm_notifications

  tags = { Name = "${var.project}-db-connections" }
}

# The fewest tasks a rolling deploy keeps running at the floor: ECS rounds
# `deployment_minimum_healthy_percent` of the desired count up (ADR-0043). The
# `max` holds the threshold at one should that percent ever be 0, where a
# deploy may stop every task and this alarm would mail on it again; keep the
# percent above 0 or revisit ADR-0058.
locals {
  fleet_alarm_threshold = max(
    ceil(var.app_min_tasks * aws_ecs_service.app.deployment_minimum_healthy_percent / 100),
    1
  )
}

# The fleet below what a deploy keeps serving, counted as targets passing the
# load balancer's health check. This read Container Insights' RunningTaskCount
# until Container Insights was turned off to save its metric charge
# (ADR-0064); HealthyHostCount is free and also counts a task that runs but
# fails its health check, which RunningTaskCount could not see.
#
# `treat_missing_data = "breaching"` because a target group with nothing
# registered may publish nothing at all, and that is the outage this alarm
# exists for. Under the default it would go to INSUFFICIENT_DATA and stay
# silent through exactly the case it is named for.
#
# Below the deploy's healthy minimum, not below the floor (ADR-0058): one of
# two, two of three or four. At the floor this mailed on 12 of 12 deploys and
# on nothing else, and no sample count separates that dip from a real one, so
# the threshold is the dip itself, read from the service so the two move
# together. What this gives up is the fleet short of its desired count by what
# a deploy stops, which ECS replacement and the deployment circuit breaker
# answer and the 5XX alarms still see.
resource "aws_cloudwatch_metric_alarm" "fleet_below_floor" {
  alarm_name        = "${var.project}-fleet-below-floor"
  alarm_description = "Fewer than ${local.fleet_alarm_threshold} app tasks passed the load balancer health check for three minutes running. A rolling deploy keeps at least that many, so this is an outage or a crash loop."

  namespace   = "AWS/ApplicationELB"
  metric_name = "HealthyHostCount"
  statistic   = "Minimum"

  comparison_operator = "LessThanThreshold"
  threshold           = local.fleet_alarm_threshold
  period              = 60
  evaluation_periods  = 3
  datapoints_to_alarm = 3
  treat_missing_data  = "breaching"

  dimensions = { LoadBalancer = aws_lb.app.arn_suffix, TargetGroup = aws_lb_target_group.app.arn_suffix }

  alarm_actions = local.alarm_notifications
  ok_actions    = local.alarm_notifications

  tags = { Name = "${var.project}-fleet-below-floor" }
}

# The database running short of memory, which is the risk ADR-0064 accepts by
# running `db.t4g.micro` off season. That class has 1 GiB, and in September
# 2026, before term start and on a smaller dataset, it sat at 131 to 180 MiB
# freeable with about 32 MiB swapped. Below 64 MiB the next step is heavier
# swapping and slower queries, so this fires with room left to move back to
# `db.t4g.small`. `t4g.small` never dropped below 889 MiB free through term,
# so the alarm stays quiet there. docs/load-tests/2026-10-19-term-start-review.md
# has the numbers.
#
# Two five-minute periods so an autovacuum or a backup does not mail.
resource "aws_cloudwatch_metric_alarm" "db_memory" {
  alarm_name        = "${var.project}-db-memory"
  alarm_description = "RDS freeable memory stayed below 64 MiB for ten minutes, which is the instance class too small for the working set."

  namespace   = "AWS/RDS"
  metric_name = "FreeableMemory"
  statistic   = "Minimum"

  comparison_operator = "LessThanThreshold"
  threshold           = 64 * 1024 * 1024
  period              = 300
  evaluation_periods  = 2
  datapoints_to_alarm = 2

  dimensions = { DBInstanceIdentifier = aws_db_instance.main.identifier }

  alarm_actions = local.alarm_notifications
  ok_actions    = local.alarm_notifications

  tags = { Name = "${var.project}-db-memory" }
}

# A request queued for a database connection. The app samples pg-pool's
# `waitingCount` every second and logs a minute of samples as one Embedded
# Metric Format line (`startPoolMetrics` in `src/lib/_internal/db-pool.ts`),
# which CloudWatch Logs turns into this metric with no dimensions, so the
# `Maximum` is the worst second on any task. The namespace and metric name are
# the `POOL_METRICS` constants there, and `db-pool.test.ts` fails if the two
# drift apart (#558).
#
# The deliberate replacement for the failed session lookups that were the only
# sign the pool ran out during the #524 load test, which ADR-0042's redaction
# made hard to spot. `db_connections` above sees the instance; this sees the
# queue in front of it, which fills before the instance does whenever one task
# holds every connection in its own pool.
#
# A queue seen in two consecutive calendar minutes. Each line holds one minute
# of one-second samples, stamped with that minute, so a burst that queues
# within one minute does not mail. Two seconds of queueing that straddle a
# minute boundary do, which is the floor of what this can mean: the rest of
# the range is two full minutes of requests slowed by the pool, failing past
# the 5 s acquire timeout. A queue that forms and drains between two samples is
# not seen at all. A starting point like the others; retune it once
# a term start has been watched. `notBreaching` because a fleet at zero tasks
# publishes nothing here, and `fleet_below_floor` is the alarm for that.
resource "aws_cloudwatch_metric_alarm" "db_pool_waiting" {
  alarm_name        = "${var.project}-db-pool-waiting"
  alarm_description = "Requests queued for a database connection in each of two consecutive minutes, which is the pool running out on at least one task."

  namespace   = "eecs-capstone/db-pool"
  metric_name = "PoolWaiting"
  statistic   = "Maximum"

  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  period              = 60
  evaluation_periods  = 2
  datapoints_to_alarm = 2
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alarm_notifications
  ok_actions    = local.alarm_notifications

  tags = { Name = "${var.project}-db-pool-waiting" }
}

# A failed automatic AI write, counted from the app's own log because nothing
# else records one. The background refresh ADR-0053 describes runs after a save
# or publish has committed and catches everything, so a Bedrock outage costs
# the proposer nothing; before this it told nobody either (#548).
#
# A regex, anchored at the start of the line, because a phrase matched anywhere
# can be written by a stranger: Better Auth logs a rejected `callbackURL` or
# `Origin` word for word, so two unauthenticated requests carrying "social
# summary failed" would mail, or hold the alarm in ALARM through a real outage.
# `redactingAuthLogger` collapses newlines, so that text cannot start a line of
# its own either. The syntax has no parentheses, so each `|` alternative
# carries its own `^`. Case sensitive, which is what keeps each failure
# counted once:
#
# - The first two alternatives are `Project refresh for <id>: embedding
#   <outcome>, social summary <outcome>, <n> ms`, the one line `refreshAndLog`
#   in `src/server/_internal/project-refresh.ts` prints per refresh, when
#   either outcome is `failed`. A line with both failed is one event and counts
#   once. A truncated summary reports `failed` through the same line. A task
#   stopped mid-refresh prints nothing, and that write is not counted.
# - The third is the error `refreshInterestsEmbedding` in
#   `project-embeddings.ts` prints, the third automatic writer, which has no
#   refresh line of its own.
#
# The capitalised `Embedding failed for project` and `Social summary failed
# for project` errors are left out on purpose: each is the same failure the
# refresh line already reports, so matching them would count it twice.
# `project-refresh.test.ts` runs this pattern against the line the code prints,
# so rewording either side fails a test instead of quietly zeroing the metric.
# The `aws logs tail` recipe in DEPLOYMENT.md, which lists the lines behind a
# mail, matches looser phrases on purpose and no test checks it, so change it
# in the same commit.
#
# No `default_value`. With one, every unmatched line on the group would publish
# a zero; without it the metric exists only when something failed.
resource "aws_cloudwatch_log_metric_filter" "ai_write_failures" {
  name           = "${var.project}-ai-write-failures"
  log_group_name = aws_cloudwatch_log_group.app.name
  pattern        = "%^Project refresh for \\S+: embedding failed,|^Project refresh for \\S+: embedding [a-z]+, social summary failed,|^Embedding failed for user interests %"

  metric_transformation {
    name      = "AiWriteFailures"
    namespace = "${var.project}/ai-writes"
    value     = "1"
    unit      = "Count"
  }
}

# About fifteen refreshes a day and one failure in the last thirty days, so a
# single failure is the noise a design without retries accepts (a project's
# next save or a sweep puts it right; an interest embedding waits for that
# user's next save, since no sweep covers it) and two in three hours more
# likely has a cause: Bedrock down, or a setting the endpoint refuses, like
# the `minimal` effort that failed every social summary on 2026-09-21 without
# anybody hearing of it (`docs/QUIRKS.md`, Amazon Bedrock). One three-hour
# period rather than three one-hour ones because the question is how many
# failed, not in how many hours any did. The window slides (no
# `evaluation_window` is set), so any two failures within three hours of each
# other mail, wherever the clock hours fall.
#
# `notBreaching` because the filter publishes nothing until something fails,
# so missing data is the healthy state rather than a gap to worry about. It
# also means an OK after ALARM says only that at least three hours passed with
# fewer than two failures, not that anything was fixed: a configuration still
# refused on every call goes OK whenever refreshes are sparse, so read the
# recovery mail that way.
resource "aws_cloudwatch_metric_alarm" "ai_write_failures" {
  alarm_name        = "${var.project}-ai-write-failures"
  alarm_description = "Automatic AI writes (a project embedding, a social summary or an interest embedding) failed at least twice in three hours. The saves that started them succeeded, and each row kept what it had before."

  namespace   = aws_cloudwatch_log_metric_filter.ai_write_failures.metric_transformation[0].namespace
  metric_name = aws_cloudwatch_log_metric_filter.ai_write_failures.metric_transformation[0].name
  statistic   = "Sum"

  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 2
  period              = 10800
  evaluation_periods  = 1
  datapoints_to_alarm = 1
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alarm_notifications
  ok_actions    = local.alarm_notifications

  tags = { Name = "${var.project}-ai-write-failures" }
}

# A failed email, counted from the app's own log because nothing else records
# one. Every notifier catches its own send failure, logs one line and returns:
# nothing retries and nothing queues (#708), so an SES outage, a revoked
# identity or a sandboxed account was first heard of as people saying their
# codes never came (#892). Some of these mails are the only channel: a walk-in
# inventory holder has no account, a named mentor or an account-less proposer
# has no bell, and a sign-in code exists nowhere else.
#
# Each alternative names one line rather than matching a word, because the
# lines share none: `Request notice failed for request` carries no "email".
# Anchored with `^` on each for the reason the filter above gives, and with no
# parentheses because the syntax has none, which is why the inventory line
# stops before its `(<type>)`. The lines, and who prints them:
#
# - `Sending a sign-in code failed`: `sendVerificationOTP`, `src/lib/auth.ts`.
# - `Review`, `Comment`, `Delete`, `Reassignment`, `Mentor` and `Duplicate
#   email failed for project`: `src/server/_internal/project-emails.ts`.
# - `Inventory email failed` and `Request notice failed for request`:
#   `inventory-emails.ts` beside it.
# - `Role change email failed` and `Ban email failed`: `account-emails.ts`.
# - `Staff edit email failed for project` and `Staff edit email sweep failed`:
#   the proposer edit notice's sweep, `staff-edit-emails.ts` (#839). The one
#   exception to "nothing retries": its rows stay claimed and a sweep ten
#   minutes on sends them again, so a line here is late mail, not lost mail,
#   unless it repeats.
#
# Left out on purpose: `Refunding a sign-in code send failed` and
# `Verification mail counter failed` are the per-recipient counter failing,
# not mail being lost. `email-failures.test.ts` drives each notifier to its
# failure and runs this pattern on what it prints, and
# `email-otp-send-failure.integration.test.ts` does the same for the sign-in
# line, so rewording either side fails a test instead of zeroing the metric.
# The `aws logs tail` recipe in DEPLOYMENT.md tails this exact pattern, and
# `email-failures.test.ts` holds it to that.
#
# No `default_value`, as above: the metric exists only when something failed.
resource "aws_cloudwatch_log_metric_filter" "email_failures" {
  name           = "${var.project}-email-failures"
  log_group_name = aws_cloudwatch_log_group.app.name
  pattern        = "%^Sending a sign-in code failed|^Review email failed for project|^Comment email failed for project|^Delete email failed for project|^Reassignment email failed for project|^Mentor email failed for project|^Duplicate email failed for project|^Inventory email failed|^Request notice failed for request|^Role change email failed|^Ban email failed|^Staff edit email failed for project|^Staff edit email sweep failed%"

  metric_transformation {
    name      = "EmailFailures"
    namespace = "${var.project}/email"
    value     = "1"
    unit      = "Count"
  }
}

# One failure in an hour, unlike the AI writes' two in three. Mail is rare
# (eight one-email requests in two months, per #890) and none of these lines
# appeared in the 30 days `/ecs/eecs-capstone` retains on 2026-11-17, so a
# single failure is not background noise, and the mail it was carrying is gone
# for good: no save or sweep sends it again. One SES outage fails every send
# in it and still mails once, since the alarm stays in ALARM until an hour
# passes without a failure.
#
# `notBreaching` for the reason the AI alarm gives, and its OK means the same
# thing: an hour with no failed send, which while mail is this sparse can be
# an hour in which nothing tried to send. Send a sign-in code to yourself
# before reading an OK as SES recovered.
resource "aws_cloudwatch_metric_alarm" "email_failures" {
  alarm_name        = "${var.project}-email-failures"
  alarm_description = "An email the app tried to send failed (a sign-in code, a project, inventory or account notice). Nothing retries it but the proposer edit notice, which a sweep sends again in ten minutes, so the person it was for has not been told."

  namespace   = aws_cloudwatch_log_metric_filter.email_failures.metric_transformation[0].namespace
  metric_name = aws_cloudwatch_log_metric_filter.email_failures.metric_transformation[0].name
  statistic   = "Sum"

  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  period              = 3600
  evaluation_periods  = 1
  datapoints_to_alarm = 1
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alarm_notifications
  ok_actions    = local.alarm_notifications

  tags = { Name = "${var.project}-email-failures" }
}
