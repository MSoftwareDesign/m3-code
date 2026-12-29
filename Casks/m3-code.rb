cask "m3-code" do
  version "0.1.76"
  sha256 "145aa858cd522498a80a13e41cbfe9375bf84bd5f4e9a65d76dc852662634990"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
