"""Tests for the Cloudflare Access browser login defaults."""

import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location(
    "cf_access", Path(__file__).with_name("cf-access.py")
)
access = importlib.util.module_from_spec(spec)
spec.loader.exec_module(access)


class AccessLoginTests(unittest.TestCase):
    def provision(self, *flags, providers=None):
        argv = ["cf-access.py", "--name", "test", "--domain", "test.example", "--email", "user@example.test", *flags]
        if providers is None:
            providers = [
                {"id": "account", "type": "cloudflare"},
                {"id": "email", "type": "onetimepin"},
                {"id": "unrelated", "type": "google"},
            ]
        with (
            patch("sys.argv", argv),
            patch.dict("os.environ", {"CLOUDFLARE_ACCOUNT_ID": "account-id"}),
            patch.object(access, "api_token", return_value="fake-token"),
            patch.object(access.httpx, "Client"),
            patch.object(access, "unwrap", side_effect=[providers, []]),
            patch.object(access, "upsert") as upsert,
        ):
            access.main()
        self.apps = [call.args[3] for call in upsert.call_args_list]
        return self.apps[0]

    def test_default_offers_both_sign_in_methods_for_one_month(self):
        app = self.provision()
        self.assertEqual(app["allowed_idps"], ["account", "email"])
        self.assertFalse(app["auto_redirect_to_identity"])
        self.assertEqual(app["session_duration"], "730h")

    def test_explicit_single_provider_keeps_automatic_redirect(self):
        app = self.provision("--idp", "onetimepin")
        self.assertEqual(app["allowed_idps"], ["email"])
        self.assertTrue(app["auto_redirect_to_identity"])

    def test_provider_order_does_not_trigger_an_update(self):
        app = self.provision()
        self.assertFalse(access.drifted(app, {**app, "allowed_idps": ["email", "account"]}))

    def test_pwa_keeps_bypass_separate_from_named_browser_access(self):
        app = self.provision("--pwa", "--domain", "preview.example")
        self.assertEqual(app["allowed_idps"], ["account", "email"])
        self.assertEqual(app["policies"][0]["include"], [{"email": {"email": "user@example.test"}}])
        assets = self.apps[1]
        self.assertEqual(assets["allowed_idps"], ["account"])
        self.assertEqual(assets["policies"][0]["decision"], "bypass")
        self.assertEqual(assets["policies"][0]["include"], [{"everyone": {}}])
        self.assertEqual(
            [d["uri"] for d in assets["destinations"]],
            [host + path for host in ("test.example", "preview.example")
             for path in access.PWA_PUBLIC_PATHS],
        )

    def test_missing_or_ambiguous_pin_fails_before_provisioning(self):
        for count in (0, 2):
            providers = [{"id": "account", "type": "cloudflare"}]
            providers.extend({"id": str(i), "type": "onetimepin"} for i in range(count))
            with self.subTest(count=count), self.assertRaisesRegex(SystemExit, "onetimepin"):
                self.provision(providers=providers)
