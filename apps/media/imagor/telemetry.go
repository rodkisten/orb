package main

import (
	"errors"
	"net/url"
	"os"
	"regexp"
	"time"

	"github.com/getsentry/sentry-go"
)

var publicKeyPattern = regexp.MustCompile(`^[a-zA-Z0-9]{12,64}$`)
var projectPattern = regexp.MustCompile(`^/\d+$`)
var releasePattern = regexp.MustCompile(`^[a-fA-F0-9]{40}$`)

func initTelemetry() {
	dsn := os.Getenv("RUSTRAK_IMAGOR_DSN")
	if dsn == "" {
		dsn = os.Getenv("RUSTRAK_DSN")
	}
	u, err := url.Parse(dsn)
	if err != nil || u.Scheme != "https" || u.Host != "errors.migos.club" || u.User == nil || !publicKeyPattern.MatchString(u.User.Username()) || !projectPattern.MatchString(u.Path) || u.RawQuery != "" || u.Fragment != "" {
		return
	}
	if _, hasPassword := u.User.Password(); hasPassword {
		return
	}
	release := os.Getenv("ORB_RELEASE_SHA")
	if !releasePattern.MatchString(release) {
		release = ""
	}
	_ = sentry.Init(sentry.ClientOptions{
		Dsn: dsn, Environment: "production", Release: release, EnableTracing: false,
		BeforeSend: func(event *sentry.Event, _ *sentry.EventHint) *sentry.Event {
			return &sentry.Event{
				EventID: event.EventID, Timestamp: event.Timestamp, Platform: "go",
				Level: sentry.LevelError, Environment: "production", Release: release,
				Fingerprint: []string{"orb-media-imagor", "panic"},
				Tags: map[string]string{"service": "orb-media-imagor", "runtime": "go"},
				Exception: []sentry.Exception{{Type: "ServiceError", Value: "panic"}},
			}
		},
	})
}

func reportPanic() {
	if value := recover(); value != nil {
		sentry.CaptureException(errors.New("imagor panic"))
		sentry.Flush(2 * time.Second)
		panic(value)
	}
}
