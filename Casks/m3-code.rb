cask "m3-code" do
  version "0.1.51"
  sha256 "3141ece751cf9e09bee168cd9ee137699a71f996623e5f3b6ea1e431b89c2282"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
