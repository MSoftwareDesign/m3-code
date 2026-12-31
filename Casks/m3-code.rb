cask "m3-code" do
  version "0.1.95"
  sha256 "c40b48bcaa72e0c679ff4fba37536092d97031a51729a663c159ca73d3759263"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
